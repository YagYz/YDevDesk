//! Loopback dinleyici: token doğrulama ve bağlantı işleme. Teslimat döngüsü Task 4.
use super::core::Peer;
use super::proto::{endpoint_path, Endpoint, Request, Response, MAX_LINE_BYTES};
use sha2::{Digest, Sha256};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::Arc;

/// Broker'ın uygulamayla konuştuğu arayüz (gerçek uygulama Task 4'te bağlanır).
pub trait Host: Send + Sync {
    fn peers(&self) -> Vec<Peer>;
    fn is_idle(&self, session: &str) -> bool;
    fn deliver(&self, session: &str, text: &str) -> Result<(), String>;
    fn open_session(&self, agent: &str, repo: &str, bypass: bool) -> Result<String, String>;
    fn mark_pending(&self, session: &str, count: usize);
}

pub struct Broker {
    pub port: u16,
    token: String,
    host: Arc<dyn Host>,
}

/// 32 baytlık rastgele token (hex). OS tohumlu RandomState + zaman + pid, sha2 ile karılır.
fn gen_token() -> String {
    #[cfg(unix)]
    {
        use std::io::Read;
        let mut b = [0u8; 32];
        if std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok() {
            return b.iter().map(|x| format!("{x:02x}")).collect();
        }
    }
    // Yedek: OS tohumlu RandomState + zaman + pid.
    let mut hasher = Sha256::new();
    for i in 0..8u32 {
        let mut h = RandomState::new().build_hasher();
        h.write_u32(i);
        hasher.update(h.finish().to_le_bytes());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    hasher.update(now.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Sabit zamanlı karşılaştırma.
fn ct_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= (*a.get(i).unwrap_or(&0) ^ *b.get(i).unwrap_or(&0)) as usize;
    }
    diff == 0
}

impl Broker {
    pub fn start(host: Arc<dyn Host>) -> std::io::Result<Arc<Broker>> {
        Self::start_at(host, &endpoint_path())
    }

    /// Dinleyiciyi açar, bağlantı dosyasını `path`'e yazar.
    pub fn start_at(host: Arc<dyn Host>, path: &Path) -> std::io::Result<Arc<Broker>> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let token = gen_token();
        let ep = serde_json::to_string(&Endpoint { port, token: token.clone() })
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
        crate::write_private_file(path, &ep).map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
        let broker = Arc::new(Broker { port, token, host });
        let b = broker.clone();
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                match conn {
                    Ok(conn) => {
                        let b = b.clone();
                        std::thread::spawn(move || b.handle(conn));
                    }
                    // EMFILE gibi kalıcı hatalarda CPU yakma.
                    Err(_) => std::thread::sleep(std::time::Duration::from_millis(100)),
                }
            }
        });
        Ok(broker)
    }

    fn handle(&self, stream: TcpStream) {
        // hello için kısa zaman aşımı: doğrulanmamış istemci thread'i tutamaz.
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
        let Ok(mut writer) = stream.try_clone() else { return };
        let ctl = stream.try_clone().ok();
        let mut reader = BufReader::new(stream);
        let send = |w: &mut TcpStream, r: &Response| -> bool {
            let mut s = serde_json::to_string(r).unwrap_or_default();
            s.push('\n');
            w.write_all(s.as_bytes()).is_ok()
        };
        let mut hello_done = false;
        loop {
            let mut buf = Vec::new();
            let n = match (&mut reader).take(MAX_LINE_BYTES as u64 + 1).read_until(b'\n', &mut buf) {
                Ok(n) => n,
                Err(_) => return,
            };
            if n == 0 {
                return;
            }
            if buf.last() != Some(&b'\n') && buf.len() > MAX_LINE_BYTES {
                send(&mut writer, &Response::Err { message: "Satır çok uzun".into() });
                // İstemcinin RST almaması için satır sonuna kadar (sınırlı) oku ve at.
                let mut skipped = 0usize;
                let mut sink = Vec::new();
                while skipped < (16 << 20) {
                    sink.clear();
                    match (&mut reader).take(65536).read_until(b'\n', &mut sink) {
                        Ok(0) | Err(_) => break,
                        Ok(k) => {
                            skipped += k;
                            if sink.last() == Some(&b'\n') {
                                break;
                            }
                        }
                    }
                }
                return;
            }
            let req: Request = match serde_json::from_slice(&buf) {
                Ok(r) => r,
                Err(e) => {
                    let ok = send(&mut writer, &Response::Err { message: format!("Geçersiz istek: {e}") });
                    // Doğrulanmamış istemci bozuk satırla bağlantıyı açık tutamaz.
                    if !ok || !hello_done {
                        return;
                    }
                    continue;
                }
            };
            let resp = if !hello_done {
                match req {
                    Request::Hello { token, session, .. } => {
                        if !ct_eq(&token, &self.token) {
                            send(&mut writer, &Response::Err { message: "Geçersiz token".into() });
                            return;
                        }
                        if !self.host.peers().iter().any(|p| p.session == session) {
                            send(&mut writer, &Response::Err { message: "bilinmeyen oturum".into() });
                            return;
                        }
                        hello_done = true;
                        if let Some(c) = &ctl {
                            let _ = c.set_read_timeout(None);
                        }
                        Response::Ok { text: "hazır".into() }
                    }
                    _ => {
                        send(&mut writer, &Response::Err { message: "İlk istek hello olmalı".into() });
                        return;
                    }
                }
            } else {
                match req {
                    Request::Hello { .. } => Response::Err { message: "hello zaten yapıldı".into() },
                    Request::List => Response::Peers { peers: self.host.peers() },
                    // Task 4'te doldurulacak.
                    Request::Handoff { .. } | Request::OpenSession { .. } | Request::Done { .. } => {
                        Response::Err { message: "henüz desteklenmiyor".into() }
                    }
                }
            };
            if !send(&mut writer, &resp) {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::handoff::client::Client;
    use std::net::TcpStream;

    struct Fake;
    impl Host for Fake {
        fn peers(&self) -> Vec<Peer> {
            vec![Peer { session: "s1".into(), agent: "claude".into(), repo: Some("/r".into()), bypass: false }]
        }
        fn is_idle(&self, _: &str) -> bool { true }
        fn deliver(&self, _: &str, _: &str) -> Result<(), String> { Ok(()) }
        fn open_session(&self, _: &str, _: &str, _: bool) -> Result<String, String> { Ok("n".into()) }
        fn mark_pending(&self, _: &str, _: usize) {}
    }

    fn setup() -> (tempfile::TempDir, std::path::PathBuf, Arc<Broker>) {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("handoff.json");
        let b = Broker::start_at(Arc::new(Fake), &p).unwrap();
        (d, p, b)
    }

    fn raw(b: &Broker) -> (TcpStream, BufReader<TcpStream>) {
        let s = TcpStream::connect(("127.0.0.1", b.port)).unwrap();
        s.set_read_timeout(Some(std::time::Duration::from_secs(10))).unwrap();
        let r = BufReader::new(s.try_clone().unwrap());
        (s, r)
    }

    #[test]
    fn hello_then_list_returns_peers() {
        let (_d, p, _b) = setup();
        let mut c = Client::connect_at(&p, "s1", "claude", Path::new("/r")).unwrap();
        match c.call(&Request::List).unwrap() {
            Response::Peers { peers } => assert_eq!(peers.len(), 1),
            r => panic!("beklenmeyen: {r:?}"),
        }
        let r = c.call(&Request::Done { handoff_id: "x".into(), summary: "y".into() }).unwrap();
        assert_eq!(r, Response::Err { message: "henüz desteklenmiyor".into() });
    }

    #[test]
    fn wrong_token_rejected() {
        let (_d, p, b) = setup();
        let (mut s, mut r) = raw(&b);
        let hello = r#"{"op":"hello","token":"yanlis","session":"s1","agent":"claude","cwd":"/r"}"#;
        writeln!(s, "{hello}").unwrap();
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        match serde_json::from_str::<Response>(&line).unwrap() {
            Response::Err { message } => assert!(message.contains("token"), "{message}"),
            r => panic!("beklenmeyen: {r:?}"),
        }
        line.clear();
        assert_eq!(r.read_line(&mut line).unwrap(), 0, "bağlantı kapanmalı");
        assert!(Client::connect_at(&p, "s1", "claude", Path::new("/r")).is_ok());
    }

    fn expect_err_and_eof(payload: &str) {
        let (_d, _p, b) = setup();
        let (mut s, mut r) = raw(&b);
        writeln!(s, "{payload}").unwrap();
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        assert!(matches!(serde_json::from_str::<Response>(&line).unwrap(), Response::Err { .. }), "{line}");
        line.clear();
        assert_eq!(r.read_line(&mut line).unwrap(), 0, "bağlantı kapanmalı");
    }

    #[test]
    fn garbage_before_hello_closes() {
        expect_err_and_eof("bu json degil");
    }

    #[test]
    fn list_before_hello_closes() {
        expect_err_and_eof(r#"{"op":"list"}"#);
    }

    #[test]
    fn unknown_session_rejected() {
        let (_d, p, _b) = setup();
        let e = Client::connect_at(&p, "yok", "claude", Path::new("/r")).err().unwrap();
        assert!(e.contains("bilinmeyen oturum"), "{e}");
    }

    #[test]
    fn oversized_line_rejected() {
        let (_d, p, b) = setup();
        let (mut s, mut r) = raw(&b);
        let big = vec![b'a'; MAX_LINE_BYTES + 100];
        let _ = s.write_all(&big);
        let _ = s.write_all(b"\n");
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        assert!(line.contains("uzun"), "{line}");
        assert!(Client::connect_at(&p, "s1", "claude", Path::new("/r")).is_ok());
    }
}
