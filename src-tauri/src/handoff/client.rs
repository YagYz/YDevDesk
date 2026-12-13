//! Broker'a bağlanan istemci (MCP sürecinde kullanılır).
use super::proto::{endpoint_path, Endpoint, Request, Response, MAX_LINE_BYTES};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

pub struct Client {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
    broken: bool,
}

impl Client {
    pub fn connect(session: &str, agent: &str, cwd: &Path) -> Result<Client, String> {
        Self::connect_at(&endpoint_path(), session, agent, cwd)
    }

    /// Verilen bağlantı dosyasıyla bağlanır ve `hello` el sıkışmasını yapar.
    pub fn connect_at(path: &Path, session: &str, agent: &str, cwd: &Path) -> Result<Client, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("YDevDesk devir hizmeti bulunamadı: {e}"))?;
        let ep: Endpoint = serde_json::from_str(&raw).map_err(|e| format!("Bağlantı dosyası bozuk: {e}"))?;
        // Eski/ölü bir bağlantı dosyası MCP başlangıcını geciktirmesin: kısa bağlanma ve hello zaman aşımı.
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, ep.port));
        let stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500))
            .map_err(|e| format!("YDevDesk devir hizmetine bağlanılamadı: {e}"))?;
        stream.set_read_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
        let writer = stream.try_clone().map_err(|e| e.to_string())?;
        let mut c = Client { reader: BufReader::new(stream), writer, broken: false };
        let hello = Request::Hello {
            token: ep.token,
            session: session.into(),
            agent: agent.into(),
            cwd: cwd.to_string_lossy().into_owned(),
        };
        match c.call(&hello)? {
            Response::Err { message } => Err(message),
            _ => {
                // El sıkışma bitti: araç çağrıları için normal okuma zaman aşımı.
                c.reader
                    .get_ref()
                    .set_read_timeout(Some(Duration::from_secs(10)))
                    .map_err(|e| e.to_string())?;
                Ok(c)
            }
        }
    }

    pub fn call(&mut self, req: &Request) -> Result<Response, String> {
        if self.broken {
            return Err("bağlantı bozuk, yeniden bağlan".into());
        }
        let mut line = serde_json::to_string(req).map_err(|e| e.to_string())?;
        line.push('\n');
        if let Err(e) = self.writer.write_all(line.as_bytes()) {
            self.broken = true;
            return Err(e.to_string());
        }
        let mut buf = Vec::new();
        // Zaman aşımı/IO hatasında yanıt sonradan gelip sonraki çağrıyla karışabilir.
        let n = match (&mut self.reader).take(MAX_LINE_BYTES as u64 + 1).read_until(b'\n', &mut buf) {
            Ok(n) => n,
            Err(e) => {
                self.broken = true;
                return Err(format!("Yanıt okunamadı: {e}"));
            }
        };
        if n == 0 {
            self.broken = true;
            return Err("Bağlantı kapandı".into());
        }
        if buf.last() != Some(&b'\n') && buf.len() > MAX_LINE_BYTES {
            // Kalan baytlar sonraki çağrıyı bozacağından istemci kullanılamaz sayılır.
            self.broken = true;
            return Err("Yanıt çok uzun".into());
        }
        serde_json::from_slice(&buf).map_err(|e| format!("Geçersiz yanıt: {e}"))
    }
}
