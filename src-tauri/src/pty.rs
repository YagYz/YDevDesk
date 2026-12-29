use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::{AppHandle, Emitter, State};
use crate::env_helpers::{appimage_env_actions, get_enhanced_path};
use crate::platform;


pub struct PtySession {
    writer: Box<dyn Write + Send>,
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    flow: Arc<Flow>,
}

/// Arayüzün henüz işlemediği en fazla çıktı (UTF-16 birimi, JS `string.length` ile aynı ölçü).
const MAX_UNACKED: usize = 512 * 1024;

/// Çıktı akış kontrolü: arayüz yetişemezse okuma durur, PTY tamponu dolar ve program yazarken bekler.
/// Bu olmadan sonsuz döngüde yazan bir program webview belleğini sınırsız büyütüp uygulamayı çökertir.
#[derive(Default)]
pub struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

#[derive(Default)]
struct FlowState {
    unacked: usize,
    closed: bool,
}

impl Flow {
    /// Gönderilecek çıktıyı sayar; sınır aşıldıysa arayüz onaylayana kadar bekler. Oturum kapandıysa false.
    fn reserve(&self, len: usize) -> bool {
        let Ok(guard) = self.state.lock() else { return false };
        let Ok(mut s) = self.changed.wait_while(guard, |s| !s.closed && s.unacked >= MAX_UNACKED) else {
            return false;
        };
        s.unacked += len;
        !s.closed
    }

    fn ack(&self, len: usize) {
        if let Ok(mut s) = self.state.lock() {
            s.unacked = s.unacked.saturating_sub(len);
        }
        self.changed.notify_all();
    }

    fn close(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.closed = true;
        }
        self.changed.notify_all();
    }
}

pub struct TerminalState {
    pub(crate) sessions: Arc<Mutex<HashMap<String, PtySession>>>,
    /// Oturum başına çıktı/girdi zamanları; devir teslim aracısı boşta mı diye buna bakar.
    pub(crate) activity: Arc<Mutex<HashMap<String, Activity>>>,
}

/// Bir PTY oturumunun etkinlik izi.
pub struct Activity {
    pub last_output: Instant,
    pub last_input: Instant,
    pub agent: String,
    pub bypass: bool,
    /// Kullanıcı satırı yarım bıraktı (Enter/Ctrl-C/Ctrl-U gelmedi); yapıştırma karışmasın.
    pub input_dirty: bool,
}

/// `write_pty` verisine göre yarım girdi durumunu günceller.
pub fn update_dirty(prev: bool, data: &str) -> bool {
    let data = data.replace("\x1b[200~", "").replace("\x1b[201~", "");
    let mut dirty = prev;
    for c in data.chars() {
        match c {
            '\r' | '\n' | '\x03' | '\x15' => dirty = false,
            // Kaçış dizileri (ok tuşları vb.) girdiyi değiştirmez; parçanın kalanı atılır.
            '\x1b' => break,
            c if c.is_control() => {}
            _ => dirty = true,
        }
    }
    dirty
}

/// Boşta: son 2 sn çıktı yok, son 3 sn kullanıcı girdisi yok ve yarım girdi yok.
pub fn is_idle(a: &Activity, now: Instant) -> bool {
    !a.input_dirty
        && now.saturating_duration_since(a.last_output) >= Duration::from_secs(2)
        && now.saturating_duration_since(a.last_input) >= Duration::from_secs(3)
}

/// Bracketed-paste gövdesi ve 150 ms sonra yazılacak Enter.
pub fn paste_payload(text: &str) -> (String, String) {
    // Kontrol karakterleri (ESC dâhil) atılır: erken `\x1b[201~` yapıştırmayı bitirip komut enjekte edemesin.
    let clean: String = text.chars().filter(|c| *c == '\n' || *c == '\t' || !c.is_control()).collect();
    (format!("\x1b[200~{}\x1b[201~", clean), "\r".to_string())
}

/// Metni oturuma bracketed-paste ile yazar, 150 ms sonra Enter gönderir.
/// `last_input` güncellenmez (kullanıcı girdisi sayılmaz). Uyku sırasında kilit tutulmaz.
pub fn deliver(state: &TerminalState, session: &str, text: &str) -> Result<(), String> {
    let (body, enter) = paste_payload(text);
    write_raw(&state.sessions, session, &body)?;
    let sessions = state.sessions.clone();
    let activity = state.activity.clone();
    let session = session.to_string();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(150));
        // Oturum bu sürede kapandıysa (ya da id yeniden kullanıldıysa) Enter gönderme.
        let alive = activity.lock().map(|a| a.contains_key(&session)).unwrap_or(false);
        if !alive {
            return;
        }
        let _ = write_raw(&sessions, &session, &enter);
    });
    Ok(())
}

fn write_raw(sessions: &Mutex<HashMap<String, PtySession>>, id: &str, data: &str) -> Result<(), String> {
    let mut sessions = sessions.lock().map_err(|e| e.to_string())?;
    let s = sessions.get_mut(id).ok_or_else(|| "oturum kapalı".to_string())?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

/// `init_cmd`'nin ilk sözcüğünün taban adından ajan adı; tanınmazsa `shell`.
fn agent_name(init_cmd: Option<&str>) -> &'static str {
    init_cmd
        .and_then(|c| crate::handoff::core::first_command(c).split_whitespace().next())
        .and_then(|first| std::path::Path::new(first).file_name())
        .and_then(|n| n.to_str())
        .map(|n| match n {
            "claude" => "claude",
            "codex" => "codex",
            "agy" => "agy",
            _ => "shell",
        })
        .unwrap_or("shell")
}


fn sanitize_pty_cmd(cmd: &mut CommandBuilder) {
    for (key, val) in appimage_env_actions() {
        match val {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        }
    }
    for key in ["APPIMAGE", "APPDIR", "ARGV0", "OWD"] {
        cmd.env_remove(key);
    }
}


/// `a && b && c` zincirini `&&`siz PowerShell 5.1'de eşdeğer kısa devreli biçime çevirir:
/// `a; if ($?) { b; if ($?) { c } }`. Böylece `pushd` başarısız olursa komut yanlış dizinde çalışmaz.
fn ps_chain(cmd: &str) -> String {
    let parts: Vec<&str> = cmd.split(" && ").collect();
    let mut out = parts[parts.len() - 1].to_string();
    for p in parts[..parts.len() - 1].iter().rev() {
        out = format!("{}; if ($?) {{ {} }}", p, out);
    }
    out
}

/// Başlangıç komutunu çalıştırıp kabuğu açık bırakan argümanlar.
/// POSIX: `-c "<komut>; exec $0"`. Windows kabukları `-c`/`exec`/`$0` bilmez:
/// cmd.exe `/K`, PowerShell `-NoExit -Command` kullanır. Windows PowerShell 5.1
/// `&&` desteklemediği için zincir `ps_chain` ile `if ($?)` biçimine çevrilir.
pub(crate) fn init_shell_args(shell: &str, init_cmd: &str) -> Vec<String> {
    let base = shell
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(shell)
        .to_ascii_lowercase();
    let base = base.strip_suffix(".exe").unwrap_or(&base);
    match base {
        "cmd" => vec!["/K".into(), init_cmd.to_string()],
        "pwsh" | "powershell" => vec![
            "-NoLogo".into(),
            "-NoExit".into(),
            "-Command".into(),
            ps_chain(init_cmd),
        ],
        _ => vec![
            "-c".into(),
            format!("{}; exec \"$0\"", init_cmd),
            shell.to_string(),
        ],
    }
}

/// Bilgi Ağı için terminale verilen ortam değişkenleri. MCP süreci bunları ajandan miras alır.
/// Ajan adı `init_cmd`'nin ilk sözcüğünün taban adından çıkarılır; tanınmazsa `shell`.
pub(crate) fn knowledge_env(session_id: &str, init_cmd: Option<&str>) -> Vec<(String, String)> {
    let agent = agent_name(init_cmd);
    // AppImage'da `current_exe()` her açılışta değişen `/tmp/.mount_*` yolunu verir; kalıcı yol `$APPIMAGE`.
    let bin = crate::knowledge::agent_setup::exe_path();
    vec![
        ("YDEVDESK_SESSION".to_string(), session_id.to_string()),
        ("YDEVDESK_AGENT".to_string(), agent.to_string()),
        ("YDEVDESK_BIN".to_string(), bin),
    ]
}

// 1. Çoklu PTY Başlatma (macOS ve Linux uyumlu terminal oturumu). Aynı oturum için tekrar çağrı güvenlidir.
#[tauri::command]
pub fn start_pty(app: AppHandle, state: State<'_, TerminalState>, session_id: String, cols: u16, rows: u16, init_cmd: Option<String>, cwd: Option<String>) -> Result<(), String> {
    {
        let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(s) = sessions.get(&session_id) {
            // Arayüz yeniden yüklendiyse eski çıktının onayı hiç gelmez; okuma takılı kalmasın.
            s.flow.ack(usize::MAX);
            return Ok(());
        }
    }

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let shell = platform::default_shell();

    let mut cmd = CommandBuilder::new(&shell);
    sanitize_pty_cmd(&mut cmd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("PATH", get_enhanced_path());
    for (k, v) in knowledge_env(&session_id, init_cmd.as_deref()) {
        cmd.env(k, v);
    }

    // Geçerli bir dizin verilmişse orada, değilse home'da başlar.
    match cwd.as_deref().map(std::path::Path::new).filter(|p| p.is_dir()) {
        Some(dir) => cmd.cwd(dir),
        None => {
            if let Some(home) = dirs::home_dir() {
                cmd.cwd(home);
            }
        }
    }

    if let Some(initial_command) = &init_cmd {
        for a in init_shell_args(&shell, initial_command) {
            cmd.arg(a);
        }
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;


    {
        let now = Instant::now();
        let mut act = state.activity.lock().map_err(|e| e.to_string())?;
        act.insert(
            session_id.clone(),
            Activity {
                last_output: now,
                last_input: now,
                agent: agent_name(init_cmd.as_deref()).to_string(),
                bypass: init_cmd.as_deref().map(crate::handoff::core::is_bypass_cmd).unwrap_or(false),
                input_dirty: false,
            },
        );
    }
    let flow = Arc::new(Flow::default());
    {
        let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
        sessions.insert(
            session_id.clone(),
            PtySession {
                writer,
                master: pair.master,
                child,
                flow: flow.clone(),
            },
        );
    }

    let event_name = format!("pty-data-{}", session_id);
    let exit_event = format!("pty-exit-{}", session_id);
    let activity = state.activity.clone();
    let act_id = session_id.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 8192];
        // Çok baytlı UTF-8 karakterlerin okuma sınırında bozulmaması için artık baytlar saklanır.
        let mut pending: Vec<u8> = Vec::new();
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            if let Ok(mut act) = activity.lock() {
                if let Some(a) = act.get_mut(&act_id) {
                    a.last_output = Instant::now();
                }
            }
            pending.extend_from_slice(&buf[..n]);
            let valid_up_to = match std::str::from_utf8(&pending) {
                Ok(_) => pending.len(),
                Err(e) => {
                    if e.error_len().is_none() {
                        e.valid_up_to()
                    } else {
                        pending.len()
                    }
                }
            };
            let chunk: Vec<u8> = pending.drain(..valid_up_to).collect();
            if !chunk.is_empty() {
                let text = String::from_utf8_lossy(&chunk).to_string();
                if !flow.reserve(text.encode_utf16().count()) {
                    break;
                }
                let _ = app.emit(&event_name, text);
            }
        }
        if let Ok(mut act) = activity.lock() {
            act.remove(&act_id);
        }
        let _ = app.emit(&exit_event, ());
    });

    Ok(())
}

// 2. Belirli PTY Oturumuna Veri Yazma
#[tauri::command]
pub fn write_pty(state: State<'_, TerminalState>, session_id: String, data: String) -> Result<(), String> {
    if let Ok(mut act) = state.activity.lock() {
        if let Some(a) = act.get_mut(&session_id) {
            a.last_input = Instant::now();
            a.input_dirty = update_dirty(a.input_dirty, &data);
        }
    }
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get_mut(&session_id) {
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())?;
        session.writer.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// 2a. Arayüzün işlediği çıktı miktarı (akış kontrolü)
#[tauri::command]
pub fn ack_pty(state: State<'_, TerminalState>, session_id: String, len: usize) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get(&session_id) {
        session.flow.ack(len);
    }
    Ok(())
}

// 2b. PTY Boyutlandırma (terminal paneli yeniden boyutlandığında kabuğa bildirilir)
#[tauri::command]
pub fn resize_pty(state: State<'_, TerminalState>, session_id: String, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get(&session_id) {
        session
            .master
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// 3. PTY Oturumunu Kapatma (kabuk süreci de sonlandırılır, sızıntı olmaz)
#[tauri::command]
pub fn close_pty(state: State<'_, TerminalState>, session_id: String) -> Result<(), String> {
    if let Ok(mut act) = state.activity.lock() {
        act.remove(&session_id);
    }
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(mut session) = sessions.remove(&session_id) {
        session.flow.close();
        let _ = session.child.kill();
    }
    Ok(())
}

// 4. Yerel Homelab / YDevHub Yapılandırmasını Otomatik Okuma

#[cfg(test)]
mod tests {
    use super::*;

    fn env_get(v: &[(String, String)], k: &str) -> Option<String> {
        v.iter().find(|(key, _)| key == k).map(|(_, val)| val.clone())
    }

    #[test]
    fn flow_blocks_until_acked() {
        let flow = Arc::new(Flow::default());
        assert!(flow.reserve(MAX_UNACKED));
        let (tx, rx) = std::sync::mpsc::channel();
        let f = flow.clone();
        thread::spawn(move || tx.send(f.reserve(1)));
        assert!(rx.recv_timeout(Duration::from_millis(100)).is_err(), "sınırda beklemeli");
        flow.ack(1);
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
    }

    #[test]
    fn flow_close_releases_reader() {
        let flow = Arc::new(Flow::default());
        assert!(flow.reserve(MAX_UNACKED));
        let (tx, rx) = std::sync::mpsc::channel();
        let f = flow.clone();
        thread::spawn(move || tx.send(f.reserve(1)));
        flow.close();
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(false));
    }

    #[test]
    fn agent_from_init_cmd() {
        for (cmd, want) in [
            (Some("claude"), "claude"),
            (Some("/usr/local/bin/agy --x"), "agy"),
            (Some("codex"), "codex"),
            (None, "shell"),
            (Some("npm run dev"), "shell"),
        ] {
            let env = knowledge_env("s1", cmd);
            assert_eq!(env_get(&env, "YDEVDESK_AGENT").as_deref(), Some(want), "cmd={:?}", cmd);
        }
    }

    #[test]
    fn init_args_per_shell() {
        let c = "pushd \"C:\\p\" && claude --resume \"id\"";
        assert_eq!(
            init_shell_args("C:\\Windows\\System32\\cmd.exe", c),
            vec!["/K".to_string(), c.to_string()]
        );
        let ps = init_shell_args("C:\\Program Files\\PowerShell\\7\\pwsh.exe", c);
        assert_eq!(&ps[..3], ["-NoLogo", "-NoExit", "-Command"]);
        assert_eq!(ps[3], "pushd \"C:\\p\"; if ($?) { claude --resume \"id\" }");
        assert_eq!(ps_chain("claude"), "claude");
        assert_eq!(ps_chain("a && b && c"), "a; if ($?) { b; if ($?) { c } }");
        let sh = init_shell_args("/bin/zsh", "cd '/p' && claude");
        assert_eq!(sh, vec!["-c", "cd '/p' && claude; exec \"$0\"", "/bin/zsh"]);
    }

    #[test]
    fn session_env_present() {
        let env = knowledge_env("sess-42", Some("claude"));
        assert_eq!(env_get(&env, "YDEVDESK_SESSION").as_deref(), Some("sess-42"));
        let bin = env_get(&env, "YDEVDESK_BIN").expect("YDEVDESK_BIN yok");
        assert!(!bin.is_empty());
    }

    #[test]
    fn idle_after_quiet_period() {
        let now = Instant::now();
        let a = Activity { last_output: now - Duration::from_secs(3), last_input: now - Duration::from_secs(4), agent: "claude".into(), bypass: false, input_dirty: false };
        assert!(is_idle(&a, now));
    }

    #[test]
    fn not_idle_while_output_recent() {
        let now = Instant::now();
        let a = Activity { last_output: now - Duration::from_secs(1), last_input: now - Duration::from_secs(10), agent: "claude".into(), bypass: false, input_dirty: false };
        assert!(!is_idle(&a, now));
    }

    #[test]
    fn not_idle_while_user_typed_recently() {
        let now = Instant::now();
        let a = Activity { last_output: now - Duration::from_secs(10), last_input: now - Duration::from_secs(1), agent: "claude".into(), bypass: false, input_dirty: false };
        assert!(!is_idle(&a, now));
    }

    #[test]
    fn delivery_uses_bracketed_paste() {
        assert_eq!(paste_payload("a\nb"), ("\x1b[200~a\nb\x1b[201~".to_string(), "\r".to_string()));
    }

    #[test]
    fn not_idle_while_input_dirty() {
        let now = Instant::now();
        let a = Activity { last_output: now - Duration::from_secs(10), last_input: now - Duration::from_secs(10), agent: "claude".into(), bypass: false, input_dirty: true };
        assert!(!is_idle(&a, now));
    }

    #[test]
    fn dirty_tracking() {
        assert!(update_dirty(false, "ab"));
        assert!(!update_dirty(true, "ab\r"));
        assert!(!update_dirty(true, "\x03"));
        assert!(!update_dirty(true, "\x15"));
        assert!(update_dirty(true, "\x1b[A"));
        assert!(!update_dirty(false, "\x1b[A"));
        assert!(!update_dirty(true, "\x1b[200~x\x1b[201~\r"));
        assert!(update_dirty(false, "\x1b[200~x\x1b[201~"));
    }

    #[test]
    fn paste_strips_control_chars() {
        let (body, _) = paste_payload("a\x1b[201~rm -rf\x07b\tc\nd");
        assert_eq!(body, "\x1b[200~a[201~rm -rfb\tc\nd\x1b[201~");
    }

    #[test]
    fn agent_name_skips_cd_prefix() {
        assert_eq!(agent_name(Some("cd '/p' && claude --resume X")), "claude");
        assert_eq!(agent_name(Some("pushd C:\\p && codex")), "codex");
        assert_eq!(agent_name(Some("cd /p && ls")), "shell");
    }
}
