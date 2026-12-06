//! Dil sunucusu (LSP) süreç yöneticisi: kabuksuz başlatma, `Content-Length` çerçeveleme,
//! stdout/stderr okuma ve uygulama kapanırken artık süreç bırakmama.
//! Arayüz (src/lib/lsp) JSON mesajlarını `lsp_send` ile yollar, `lsp-msg-<id>` olayıyla alır.

use crate::env_helpers::{find_binary, get_enhanced_path, sanitize_std_cmd};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, State};

/// Tek bir LSP mesajı gövdesi için üst sınır.
const MAX_BODY: usize = 32 * 1024 * 1024;
/// Başlık bloğu için üst sınır (`\r\n\r\n` bulunamazsa protokol bozuk sayılır).
const MAX_HEADER: usize = 8 * 1024;
/// stderr'den tek bir günlük satırı için üst sınır.
const MAX_LOG_LINE: usize = 64 * 1024;

type EventSink = Arc<dyn Fn(&str, Value) + Send + Sync>;

// ---------------------------------------------------------------------------------------------
// Çerçeveleme
// ---------------------------------------------------------------------------------------------

/// Parça parça gelen stdout baytlarından tam LSP gövdelerini çıkarır.
pub(crate) struct FrameParser {
    buf: Vec<u8>,
}

fn find_subslice(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn parse_content_length(header: &[u8]) -> Result<usize, String> {
    let text = String::from_utf8_lossy(header);
    for line in text.split("\r\n") {
        let Some((name, value)) = line.split_once(':') else { continue };
        if name.trim().eq_ignore_ascii_case("content-length") {
            return value
                .trim()
                .parse::<usize>()
                .map_err(|_| format!("Geçersiz Content-Length: '{}'", value.trim()));
        }
    }
    Err("Content-Length başlığı eksik.".to_string())
}

impl FrameParser {
    pub(crate) fn new() -> Self {
        FrameParser { buf: Vec::new() }
    }

    pub(crate) fn push(&mut self, bytes: &[u8]) -> Vec<Result<String, String>> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        loop {
            let Some(pos) = find_subslice(&self.buf, b"\r\n\r\n") else {
                if self.buf.len() > MAX_HEADER {
                    out.push(Err("LSP başlığı çok uzun veya geçersiz.".to_string()));
                    self.buf.clear();
                }
                break;
            };
            let len = match parse_content_length(&self.buf[..pos]) {
                Ok(n) => n,
                Err(e) => {
                    out.push(Err(e));
                    self.buf.drain(..pos + 4);
                    continue;
                }
            };
            if len > MAX_BODY {
                out.push(Err(format!("LSP mesajı {} MB sınırını aşıyor.", MAX_BODY / 1024 / 1024)));
                self.buf.clear();
                break;
            }
            let total = pos + 4 + len;
            if self.buf.len() < total {
                break;
            }
            let body = self.buf[pos + 4..total].to_vec();
            self.buf.drain(..total);
            match String::from_utf8(body) {
                Ok(s) => out.push(Ok(s)),
                Err(_) => out.push(Err("LSP mesajı geçerli UTF-8 değil.".to_string())),
            }
        }
        out
    }
}

// ---------------------------------------------------------------------------------------------
// Komut doğrulama / çözümleme
// ---------------------------------------------------------------------------------------------

/// `command`: çıplak ad veya mutlak yol. Kabuk metakarakteri, boşluk, `..` ve göreli yol reddedilir
/// (v1'de boşluklu yol desteklenmez).
pub(crate) fn validate_command(command: &str) -> Result<(), String> {
    if command.is_empty() {
        return Err("Sunucu komutu boş.".to_string());
    }
    const FORBIDDEN: &[char] = &[';', '&', '|', '<', '>', '$', '`', '"', '\'', '\n', '\r', ' ', '\0'];
    if let Some(c) = command.chars().find(|c| FORBIDDEN.contains(c) || c.is_control()) {
        return Err(format!("Sunucu komutunda izin verilmeyen karakter: {:?}", c));
    }
    if command.split(['/', '\\']).any(|part| part == "..") {
        return Err("Sunucu komutunda '..' kullanılamaz.".to_string());
    }
    let has_sep = command.contains('/') || command.contains('\\');
    if has_sep && !Path::new(command).is_absolute() {
        return Err("Sunucu komutu çıplak ad veya mutlak yol olmalı.".to_string());
    }
    Ok(())
}

fn is_executable_file(p: &Path) -> bool {
    if !p.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Doğrulanmış komutu çalıştırılabilir yola çevirir. Çıplak ad `find_binary` ile (Mac GUI PATH
/// sorunu için zenginleştirilmiş PATH'te); mutlak yol doğrudan (Windows'ta uzantı denenir).
pub(crate) fn resolve_command(command: &str) -> Option<PathBuf> {
    let p = Path::new(command);
    if p.is_absolute() {
        if is_executable_file(p) {
            return Some(p.to_path_buf());
        }
        if cfg!(windows) && p.extension().is_none() {
            for ext in ["exe", "cmd", "bat"] {
                let cand = p.with_extension(ext);
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
        return None;
    }
    find_binary(command)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

// ---------------------------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ProbeResult {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

fn version_with_timeout(bin: &Path, timeout: Duration) -> Option<String> {
    let mut cmd = crate::platform::hidden_command(&bin.to_string_lossy());
    cmd.arg("--version")
        .env("PATH", get_enhanced_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    sanitize_std_cmd(&mut cmd);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().ok()?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {
                if started.elapsed() >= timeout {
                    kill_tree(&mut child);
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return None,
        }
    }?;
    if !status.success() {
        return None;
    }
    let mut out = String::new();
    if let Some(mut so) = child.stdout.take() {
        let _ = so.read_to_string(&mut out);
    }
    if out.trim().is_empty() {
        out.clear();
        if let Some(mut se) = child.stderr.take() {
            let _ = se.read_to_string(&mut out);
        }
    }
    out.lines().map(str::trim).find(|l| !l.is_empty()).map(str::to_string)
}

pub(crate) fn probe(command: &str) -> ProbeResult {
    let not_found = ProbeResult { found: false, path: None, version: None };
    if validate_command(command).is_err() {
        return not_found;
    }
    let Some(path) = resolve_command(command) else { return not_found };
    ProbeResult {
        found: true,
        version: version_with_timeout(&path, Duration::from_secs(2)),
        path: Some(path.to_string_lossy().to_string()),
    }
}

// ---------------------------------------------------------------------------------------------
// Süreç yönetimi
// ---------------------------------------------------------------------------------------------

struct ServerProc {
    child: Child,
    tx: Sender<Vec<u8>>,
    alive: Arc<AtomicBool>,
    gen_id: u64,
}

/// Süreci (ve unix'te grubunu, Windows'ta ağacını) öldürür.
fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    {
        // process_group(0) ile başlatıldığı için pgid == pid; torunlar da ölür.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
    }
    #[cfg(windows)]
    {
        let _ = crate::platform::hidden_command("taskkill")
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

impl ServerProc {
    fn terminate(mut self) {
        self.alive.store(false, Ordering::SeqCst);
        kill_tree(&mut self.child);
        let _ = self.child.wait();
        // tx burada düşer: yazıcı iş parçacığı sonlanır.
    }
}

#[derive(Default)]
pub struct LspState {
    servers: Arc<Mutex<HashMap<String, ServerProc>>>,
    counter: AtomicU64,
}

fn lock(m: &Mutex<HashMap<String, ServerProc>>) -> std::sync::MutexGuard<'_, HashMap<String, ServerProc>> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn emit_log(emit: &EventSink, id: &str, text: String) {
    emit(&format!("lsp-log-{id}"), Value::String(text));
}

fn stderr_loop(mut stderr: std::process::ChildStderr, emit: EventSink, id: String, alive: Arc<AtomicBool>) {
    let mut chunk = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();
    let flush = |pending: &mut Vec<u8>| {
        if pending.is_empty() {
            return;
        }
        let line = String::from_utf8_lossy(pending).trim_end_matches('\r').to_string();
        pending.clear();
        if alive.load(Ordering::SeqCst) {
            emit_log(&emit, &id, line);
        }
    };
    loop {
        match stderr.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                for &b in &chunk[..n] {
                    if b == b'\n' {
                        flush(&mut pending);
                    } else {
                        pending.push(b);
                        if pending.len() >= MAX_LOG_LINE {
                            flush(&mut pending);
                        }
                    }
                }
            }
        }
    }
    flush(&mut pending);
}

struct ReaderCtx {
    emit: EventSink,
    id: String,
    alive: Arc<AtomicBool>,
    servers: Arc<Mutex<HashMap<String, ServerProc>>>,
    gen_id: u64,
    stderr_thread: Option<std::thread::JoinHandle<()>>,
}

fn stdout_loop(mut stdout: std::process::ChildStdout, mut ctx: ReaderCtx) {
    let mut parser = FrameParser::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut fatal: Option<String> = None;
    'outer: loop {
        match stdout.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                for item in parser.push(&buf[..n]) {
                    match item {
                        Ok(msg) => {
                            if ctx.alive.load(Ordering::SeqCst) {
                                (ctx.emit)(&format!("lsp-msg-{}", ctx.id), Value::String(msg));
                            }
                        }
                        Err(e) => {
                            fatal = Some(e);
                            break 'outer;
                        }
                    }
                }
            }
        }
    }

    // Yalnızca kayıt hâlâ bizimse (elle durdurma/yenileme değilse) çıkışı bildir.
    let proc = {
        let mut map = lock(&ctx.servers);
        match map.get(&ctx.id) {
            Some(p) if p.gen_id == ctx.gen_id => map.remove(&ctx.id),
            _ => None,
        }
    };
    let Some(mut proc) = proc else { return };

    if let Some(e) = &fatal {
        emit_log(&ctx.emit, &ctx.id, format!("LSP protokol hatası, süreç kapatılıyor: {e}"));
    }
    let mut code: Option<i32> = None;
    let deadline = Instant::now() + Duration::from_millis(if fatal.is_some() { 0 } else { 300 });
    let mut exited = false;
    loop {
        match proc.child.try_wait() {
            Ok(Some(status)) => {
                code = status.code();
                exited = true;
                break;
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => break,
        }
    }
    if !exited {
        kill_tree(&mut proc.child);
        if let Ok(status) = proc.child.wait() {
            code = status.code();
        }
    }
    // Süreç gittiği için stderr boru da kapanır; kalan satırlar çıkış olayından önce gitsin.
    if let Some(h) = ctx.stderr_thread.take() {
        let _ = h.join();
    }
    ctx.alive.store(false, Ordering::SeqCst);
    (ctx.emit)(
        &format!("lsp-exit-{}", ctx.id),
        code.map(Value::from).unwrap_or(Value::Null),
    );
}

impl LspState {
    pub(crate) fn start(
        &self,
        emit: EventSink,
        id: &str,
        command: &str,
        args: &[String],
        cwd: &str,
    ) -> Result<(), String> {
        if !valid_id(id) {
            return Err("Geçersiz sunucu kimliği (yalnızca harf, rakam, - ve _).".to_string());
        }
        validate_command(command)?;
        if !Path::new(cwd).is_dir() {
            return Err(format!("Çalışma klasörü bulunamadı: {cwd}"));
        }
        let bin = resolve_command(command)
            .ok_or_else(|| format!("Sunucu bulunamadı: {command}"))?;

        let mut cmd = crate::platform::hidden_command(&bin.to_string_lossy());
        cmd.args(args)
            .current_dir(cwd)
            .env("PATH", get_enhanced_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        sanitize_std_cmd(&mut cmd);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Sunucu başlatılamadı ({}): {e}", bin.display()))?;

        let (stdin, stdout, stderr) = match (child.stdin.take(), child.stdout.take(), child.stderr.take()) {
            (Some(i), Some(o), Some(e)) => (i, o, e),
            _ => {
                kill_tree(&mut child);
                let _ = child.wait();
                return Err("Sunucu boruları açılamadı.".to_string());
            }
        };

        let alive = Arc::new(AtomicBool::new(true));
        let gen_id = self.counter.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = channel::<Vec<u8>>();

        // Yazıcı: stdin'e sırayla yazar; dolu boru `lsp_send`'i (ana iş parçacığı) bloklamaz.
        std::thread::spawn(move || {
            let mut stdin = stdin;
            for data in rx {
                if stdin.write_all(&data).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });

        let stderr_thread = {
            let (emit, id, alive) = (emit.clone(), id.to_string(), alive.clone());
            std::thread::spawn(move || stderr_loop(stderr, emit, id, alive))
        };

        let ctx = ReaderCtx {
            emit,
            id: id.to_string(),
            alive: alive.clone(),
            servers: self.servers.clone(),
            gen_id,
            stderr_thread: Some(stderr_thread),
        };

        // Aynı kimlik varsa yenisi kayda girerken eskisi öldürülür (tek süreç garantisi).
        let old = lock(&self.servers).insert(
            id.to_string(),
            ServerProc { child, tx, alive, gen_id },
        );
        std::thread::spawn(move || stdout_loop(stdout, ctx));
        if let Some(old) = old {
            old.terminate();
        }
        Ok(())
    }

    pub(crate) fn send(&self, id: &str, message: &str) -> Result<(), String> {
        if message.len() > MAX_BODY {
            return Err("Mesaj 32 MB sınırını aşıyor.".to_string());
        }
        let tx = lock(&self.servers)
            .get(id)
            .map(|p| p.tx.clone())
            .ok_or_else(|| "Sunucu çalışmıyor.".to_string())?;
        let mut data = format!("Content-Length: {}\r\n\r\n", message.len()).into_bytes();
        data.extend_from_slice(message.as_bytes());
        tx.send(data).map_err(|_| "Sunucuya yazılamadı.".to_string())
    }

    pub(crate) fn stop(&self, id: &str) {
        let proc = lock(&self.servers).remove(id);
        if let Some(p) = proc {
            p.terminate();
        }
    }

    pub(crate) fn stop_all(&self) {
        let all: Vec<ServerProc> = lock(&self.servers).drain().map(|(_, p)| p).collect();
        for p in all {
            p.terminate();
        }
    }

    #[cfg(test)]
    fn pid_of(&self, id: &str) -> Option<u32> {
        lock(&self.servers).get(id).map(|p| p.child.id())
    }
}

impl Drop for LspState {
    fn drop(&mut self) {
        self.stop_all();
    }
}

/// Uygulama çıkışında tüm sunucuları öldürür.
pub fn stop_all(state: &LspState) {
    state.stop_all();
}

// ---------------------------------------------------------------------------------------------
// Tauri komutları
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn lsp_probe(command: String) -> Result<ProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || probe(&command))
        .await
        .map_err(|e| format!("Probe başarısız: {e}"))
}

#[tauri::command]
pub fn lsp_start(
    app: tauri::AppHandle,
    state: State<'_, LspState>,
    id: String,
    command: String,
    args: Vec<String>,
    cwd: String,
) -> Result<(), String> {
    let emit: EventSink = Arc::new(move |event, payload| {
        let _ = app.emit(event, payload);
    });
    state.start(emit, &id, &command, &args, &cwd)
}

#[tauri::command]
pub fn lsp_send(state: State<'_, LspState>, id: String, message: String) -> Result<(), String> {
    state.send(&id, &message)
}

#[tauri::command]
pub fn lsp_stop(state: State<'_, LspState>, id: String) -> Result<(), String> {
    state.stop(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, RecvTimeoutError};

    fn frame(body: &str) -> Vec<u8> {
        format!("Content-Length: {}\r\n\r\n{}", body.len(), body).into_bytes()
    }

    fn ok(v: Vec<Result<String, String>>) -> Vec<String> {
        v.into_iter().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn parser_single_frame() {
        let mut p = FrameParser::new();
        assert_eq!(ok(p.push(&frame(r#"{"a":1}"#))), vec![r#"{"a":1}"#]);
    }

    #[test]
    fn parser_two_frames_in_one_chunk() {
        let mut p = FrameParser::new();
        let mut data = frame("one");
        data.extend(frame("two"));
        assert_eq!(ok(p.push(&data)), vec!["one", "two"]);
    }

    #[test]
    fn parser_split_inside_header_and_body() {
        let data = frame("hello world");
        for cut in [5, 20, data.len() - 3] {
            let mut p = FrameParser::new();
            assert!(p.push(&data[..cut]).is_empty());
            assert_eq!(ok(p.push(&data[cut..])), vec!["hello world"]);
        }
        // bayt bayt
        let mut p = FrameParser::new();
        let mut got = Vec::new();
        for b in &data {
            got.extend(ok(p.push(&[*b])));
        }
        assert_eq!(got, vec!["hello world"]);
    }

    #[test]
    fn parser_multibyte_utf8_uses_byte_length() {
        let body = "{\"t\":\"çğş😀\"}";
        assert!(body.len() > body.chars().count());
        let mut p = FrameParser::new();
        assert_eq!(ok(p.push(&frame(body))), vec![body]);
        // gövdenin çok baytlı bir karakterin ortasında bölünmesi
        let data = frame(body);
        let mid = data.len() - 6;
        let mut p = FrameParser::new();
        assert!(p.push(&data[..mid]).is_empty());
        assert_eq!(ok(p.push(&data[mid..])), vec![body]);
    }

    #[test]
    fn parser_ignores_other_headers_and_case() {
        let mut p = FrameParser::new();
        let data = b"content-type: application/vscode-jsonrpc; charset=utf-8\r\nCONTENT-LENGTH: 2\r\n\r\n{}";
        assert_eq!(ok(p.push(data)), vec!["{}"]);
    }

    #[test]
    fn parser_missing_content_length_is_err_and_recovers() {
        let mut p = FrameParser::new();
        let mut data = b"X-Foo: bar\r\n\r\n".to_vec();
        data.extend(frame("next"));
        let out = p.push(&data);
        assert_eq!(out.len(), 2);
        assert!(out[0].is_err());
        assert_eq!(out[1].as_ref().unwrap(), "next");
    }

    #[test]
    fn parser_invalid_length_value_is_err() {
        let mut p = FrameParser::new();
        let out = p.push(b"Content-Length: abc\r\n\r\n");
        assert!(out[0].is_err());
    }

    #[test]
    fn parser_rejects_over_32mb() {
        let mut p = FrameParser::new();
        let out = p.push(format!("Content-Length: {}\r\n\r\n", MAX_BODY + 1).as_bytes());
        assert_eq!(out.len(), 1);
        assert!(out[0].is_err());
        // tam sınır kabul edilir (gövde henüz gelmedi, bekler)
        let mut p = FrameParser::new();
        assert!(p.push(format!("Content-Length: {}\r\n\r\n", MAX_BODY).as_bytes()).is_empty());
    }

    #[test]
    fn parser_invalid_utf8_body_is_err() {
        let mut p = FrameParser::new();
        let mut data = b"Content-Length: 2\r\n\r\n".to_vec();
        data.extend([0xff, 0xfe]);
        assert!(p.push(&data)[0].is_err());
    }

    #[test]
    fn parser_unterminated_header_flood_is_err() {
        let mut p = FrameParser::new();
        let out = p.push(&vec![b'a'; MAX_HEADER + 1]);
        assert!(out[0].is_err());
    }

    #[test]
    fn validate_command_accepts_names_and_absolute_paths() {
        assert!(validate_command("clangd").is_ok());
        assert!(validate_command("rust-analyzer").is_ok());
        assert!(validate_command("pyright-langserver").is_ok());
        assert!(validate_command("/usr/bin/clangd").is_ok());
        assert!(validate_command("/opt/homebrew/opt/llvm/bin/clangd").is_ok());
    }

    #[test]
    fn validate_command_rejects_shell_metacharacters_and_traversal() {
        for bad in [
            "", "a;b", "a b", "$(x)", "`x`", "a|b", "a&b", "a>b", "a<b", "a\"b", "a'b", "a\nb", "a\rb",
            "../x", "/usr/../bin/x", "./x", "bin/x", "a\0b",
        ] {
            assert!(validate_command(bad).is_err(), "reddedilmeli: {bad:?}");
        }
    }

    #[test]
    fn probe_rejects_invalid_and_missing() {
        assert!(!probe("a;b").found);
        assert!(!probe("kesinlikle-yok-xyz-lsp").found);
    }

    #[cfg(unix)]
    #[test]
    fn probe_finds_binary_with_path() {
        let r = probe("ls");
        assert!(r.found);
        assert!(r.path.is_some());
    }

    #[test]
    fn start_rejects_bad_input() {
        let st = LspState::default();
        let emit: EventSink = Arc::new(|_, _| {});
        assert!(st.start(emit.clone(), "a/b", "cat", &[], "/tmp").is_err());
        assert!(st.start(emit.clone(), "", "cat", &[], "/tmp").is_err());
        assert!(st.start(emit.clone(), "x", "a;b", &[], "/tmp").is_err());
        assert!(st.start(emit.clone(), "x", "cat", &[], "/yok/boyle/klasor").is_err());
        assert!(st.start(emit, "x", "kesinlikle-yok-xyz-lsp", &[], "/tmp").is_err());
    }

    #[cfg(unix)]
    fn channel_emitter() -> (EventSink, Receiver<(String, Value)>) {
        let (tx, rx) = channel();
        let tx = Mutex::new(tx);
        let emit: EventSink = Arc::new(move |ev, payload| {
            let _ = tx.lock().unwrap().send((ev.to_string(), payload));
        });
        (emit, rx)
    }

    #[cfg(unix)]
    fn wait_event(rx: &Receiver<(String, Value)>, name: &str) -> Value {
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            let left = end.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok((ev, v)) if ev == name => return v,
                Ok(_) => continue,
                Err(RecvTimeoutError::Timeout) | Err(RecvTimeoutError::Disconnected) => {
                    panic!("olay gelmedi: {name}")
                }
            }
        }
    }

    #[cfg(unix)]
    fn pid_alive(pid: u32) -> bool {
        unsafe { libc::kill(pid as i32, 0) == 0 }
    }

    #[cfg(unix)]
    #[test]
    fn cat_echoes_framed_message_and_stop_leaves_no_process() {
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(emit, "t1", "cat", &[], "/tmp").unwrap();
        let pid = st.pid_of("t1").unwrap();
        st.send("t1", r#"{"jsonrpc":"2.0","id":1}"#).unwrap();
        let got = wait_event(&rx, "lsp-msg-t1");
        assert_eq!(got, Value::String(r#"{"jsonrpc":"2.0","id":1}"#.to_string()));
        st.stop("t1");
        assert!(!pid_alive(pid), "süreç kalmamalı");
        assert!(st.send("t1", "{}").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn second_start_with_same_id_kills_the_first() {
        let st = LspState::default();
        let (emit, _rx) = channel_emitter();
        st.start(emit.clone(), "t2", "cat", &[], "/tmp").unwrap();
        let first = st.pid_of("t2").unwrap();
        st.start(emit, "t2", "cat", &[], "/tmp").unwrap();
        let second = st.pid_of("t2").unwrap();
        assert_ne!(first, second);
        assert!(!pid_alive(first), "eski süreç öldürülmeli");
        assert!(pid_alive(second));
        st.stop_all();
        assert!(!pid_alive(second));
    }

    #[cfg(unix)]
    #[test]
    fn stop_all_kills_every_server() {
        let st = LspState::default();
        let (emit, _rx) = channel_emitter();
        st.start(emit.clone(), "a", "cat", &[], "/tmp").unwrap();
        st.start(emit, "b", "cat", &[], "/tmp").unwrap();
        let pids = [st.pid_of("a").unwrap(), st.pid_of("b").unwrap()];
        stop_all(&st);
        for p in pids {
            assert!(!pid_alive(p));
        }
    }

    #[cfg(unix)]
    #[test]
    fn natural_exit_emits_exit_code_and_clears_state() {
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(emit.clone(), "ok", "true", &[], "/tmp").unwrap();
        assert_eq!(wait_event(&rx, "lsp-exit-ok"), Value::from(0));
        st.start(emit, "bad", "false", &[], "/tmp").unwrap();
        assert_eq!(wait_event(&rx, "lsp-exit-bad"), Value::from(1));
        assert!(st.pid_of("ok").is_none() && st.pid_of("bad").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn explicit_stop_does_not_emit_exit() {
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(emit, "s", "cat", &[], "/tmp").unwrap();
        st.stop("s");
        std::thread::sleep(Duration::from_millis(300));
        while let Ok((ev, _)) = rx.try_recv() {
            assert_ne!(ev, "lsp-exit-s");
        }
    }

    #[cfg(unix)]
    #[test]
    fn stderr_lines_become_log_events() {
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(emit, "e", "sh", &["-c".into(), "echo boom >&2; sleep 5".into()], "/tmp").unwrap();
        assert_eq!(wait_event(&rx, "lsp-log-e"), Value::String("boom".into()));
        st.stop("e");
    }

    #[cfg(unix)]
    #[test]
    fn protocol_garbage_kills_server_and_reports_exit() {
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(
            emit,
            "g",
            "sh",
            &["-c".into(), "printf 'Foo: bar\\r\\n\\r\\n'; sleep 30".into()],
            "/tmp",
        )
        .unwrap();
        wait_event(&rx, "lsp-exit-g");
        assert!(st.pid_of("g").is_none());
    }

    /// Gerçek `clangd` ile uçtan uca: Rust çerçeveleme + olay yolu `initialize` cevabını getiriyor mu?
    /// Elle çalıştır: `cargo test real_clangd -- --ignored` (clangd kurulu değilse atlanır).
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn real_clangd_initialize() {
        if resolve_command("clangd").is_none() {
            eprintln!("clangd kurulu değil; atlandı");
            return;
        }
        let st = LspState::default();
        let (emit, rx) = channel_emitter();
        st.start(emit, "rc", "clangd", &[], "/tmp").unwrap();
        st.send(
            "rc",
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":"file:///tmp","capabilities":{}}}"#,
        )
        .unwrap();
        let end = Instant::now() + Duration::from_secs(20);
        let mut got = None;
        while Instant::now() < end {
            if let Ok((ev, v)) = rx.recv_timeout(Duration::from_millis(500)) {
                if ev == "lsp-msg-rc" {
                    got = Some(v);
                    break;
                }
            }
        }
        st.stop("rc");
        let msg = got.expect("clangd cevap vermedi");
        let text = msg.as_str().expect("mesaj metin olmalı");
        assert!(text.contains("\"capabilities\""), "beklenen cevap: {text}");
    }
}
