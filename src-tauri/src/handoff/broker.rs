//! Loopback dinleyici, token doğrulama, kuyruk ve teslimat döngüsü.
use super::core::{agent_cmd, choose_agent, format_delivery, format_result, next_hop, repo_root, route, Handoff, Peer, Target};
use super::proto::{endpoint_path, Endpoint, Request, Response, MAX_LINE_BYTES};
use sha2::{Digest, Sha256};
use std::collections::hash_map::RandomState;
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

/// Yeni açılan oturumun `peers`'e girmesi için tanınan süre.
const OPEN_GRACE: Duration = Duration::from_secs(60);
/// `hello`'su düşen oturumun yeniden bağlanması için ek süre.
const RECONNECT_GRACE: Duration = Duration::from_secs(10);
/// Bekleyen öğe üst sınırı (kontrolsüz büyümeyi önler).
const MAX_QUEUE: usize = 200;

/// Broker'ın uygulamayla konuştuğu arayüz.
pub trait Host: Send + Sync {
    /// Açık terminal oturumları (repo bilgisi broker tarafından `hello`'dan birleştirilir).
    fn peers(&self) -> Vec<Peer>;
    /// `repo`: oturumun `hello`'dan bilinen git kökü (transkript eşlemesi için).
    fn is_idle(&self, session: &str, repo: Option<&str>) -> bool;
    fn deliver(&self, session: &str, text: &str) -> Result<(), String>;
    fn open_session(&self, agent: &str, repo: &str, bypass: bool, model: Option<&str>) -> Result<String, String>;
    /// Ajanın YDevDesk MCP kaydı var mı. Yoksa açılan oturum hiç `hello` göndermez; devir hemen reddedilir.
    fn mcp_ready(&self, agent: &str) -> bool;
    fn mark_pending(&self, session: &str, count: usize);
    /// Bu repoda (veya altında) en son çalışan ajan.
    fn last_agent_in_repo(&self, repo: &str) -> Option<String>;
    /// Ayarlardaki varsayılan devir ajanı.
    fn default_handoff_agent(&self) -> Option<String>;
}

/// Bir bağlantının `hello` ile bildirdiği kimlik.
#[derive(Clone)]
struct Me {
    session: String,
    agent: String,
}

struct HelloInfo {
    agent: String,
    repo: Option<String>,
    /// Bu oturum için açık MCP bağlantıları; hello yalnızca sonuncu kapanınca düşer.
    conns: HashSet<u64>,
}

enum Pending {
    Handoff { h: Handoff, from_label: String },
    Result { to: String, text: String },
}

impl Pending {
    fn to(&self) -> &str {
        match self {
            Pending::Handoff { h, .. } => &h.to,
            Pending::Result { to, .. } => to,
        }
    }
}

#[derive(Default)]
struct State {
    hello: HashMap<String, HelloInfo>,
    queue: Vec<Pending>,
    /// Oturuma en son teslim edilen devrin hop değeri.
    hop_of: HashMap<String, u8>,
    /// handoff id -> (gönderen, alıcı) oturum.
    origin: HashMap<String, (String, String)>,
    opened_at: HashMap<String, Instant>,
    /// Son bağlantısı kapanan oturumların zamanı (yeniden bağlanma ek süresi için).
    lost_at: HashMap<String, Instant>,
    last_pending: HashMap<String, usize>,
}

pub struct Broker {
    pub port: u16,
    token: String,
    host: Arc<dyn Host>,
    path: PathBuf,
    /// Yeni açılan oturuma `hello` için tanınan süre.
    grace: Duration,
    /// `hello`'su düşen oturumun yeniden bağlanması için tanınan süre.
    reconnect_grace: Duration,
    state: Mutex<State>,
    next_conn: AtomicU64,
}

/// 32 baytlık rastgele token (hex). Unix'te /dev/urandom; yedek: RandomState + zaman + pid, sha2 ile karılır.
fn gen_token() -> String {
    #[cfg(unix)]
    {
        use std::io::Read;
        let mut b = [0u8; 32];
        if std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).is_ok() {
            return b.iter().map(|x| format!("{x:02x}")).collect();
        }
    }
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

fn repo_name(repo: &str) -> String {
    Path::new(repo)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| repo.to_string())
}

fn err(m: impl Into<String>) -> Response {
    Response::Err { message: m.into() }
}

impl Broker {
    pub fn start(host: Arc<dyn Host>) -> std::io::Result<Arc<Broker>> {
        let b = Self::start_at(host, &endpoint_path())?;
        Self::spawn_ticker(&b);
        Ok(b)
    }

    /// 500 ms'de bir `tick` çalıştıran thread; broker düşünce kendiliğinden biter.
    fn spawn_ticker(b: &Arc<Broker>) {
        let w: Weak<Broker> = Arc::downgrade(b);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(500));
            match w.upgrade() {
                Some(b) => b.tick(),
                None => break,
            }
        });
    }

    /// Dinleyiciyi açar, bağlantı dosyasını `path`'e (atomik) yazar.
    pub fn start_at(host: Arc<dyn Host>, path: &Path) -> std::io::Result<Arc<Broker>> {
        Self::start_at_grace(host, path, OPEN_GRACE)
    }

    /// `start_at` + ek süre ayarı (testlerde kısa tutulur).
    pub fn start_at_grace(host: Arc<dyn Host>, path: &Path, grace: Duration) -> std::io::Result<Arc<Broker>> {
        let io = |e: String| std::io::Error::new(std::io::ErrorKind::Other, e);
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let token = gen_token();
        let ep = serde_json::to_string(&Endpoint { port, token: token.clone() }).map_err(|e| io(e.to_string()))?;
        // Önce geçici dosyaya yaz, sonra yeniden adlandır: okuyucu yarım dosya görmez.
        let tmp = path.with_extension("json.tmp");
        crate::write_private_file(&tmp, &ep).map_err(io)?;
        std::fs::rename(&tmp, path)?;
        let broker = Arc::new(Broker {
            port,
            token,
            host,
            path: path.to_path_buf(),
            grace,
            reconnect_grace: if grace == OPEN_GRACE { RECONNECT_GRACE } else { grace },
            state: Mutex::new(State::default()),
            next_conn: AtomicU64::new(1),
        });
        let w = Arc::downgrade(&broker);
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                match conn {
                    Ok(conn) => {
                        let Some(b) = w.upgrade() else { break };
                        std::thread::spawn(move || b.handle(conn));
                    }
                    // EMFILE gibi kalıcı hatalarda CPU yakma.
                    Err(_) => std::thread::sleep(Duration::from_millis(100)),
                }
            }
        });
        Ok(broker)
    }

    /// Bağlantı dosyası hâlâ bizim token'ımızı taşıyorsa siler.
    pub fn shutdown(&self) {
        let ours = std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|s| serde_json::from_str::<Endpoint>(&s).ok())
            .map(|e| e.token == self.token)
            .unwrap_or(false);
        if ours {
            let _ = std::fs::remove_file(&self.path);
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Host oturum listesi + `hello`'dan gelen repo/ajan bilgisi.
    fn merged_peers(&self, st: &State) -> Vec<Peer> {
        self.host
            .peers()
            .into_iter()
            .map(|mut p| {
                if let Some(h) = st.hello.get(&p.session) {
                    if h.repo.is_some() {
                        p.repo = h.repo.clone();
                    }
                    if !matches!(p.agent.as_str(), "claude" | "agy" | "codex") && !h.agent.is_empty() {
                        p.agent = h.agent.clone();
                    }
                }
                p
            })
            .collect()
    }

    fn label(peers: &[Peer], session: &str, fallback: &str) -> String {
        match peers.iter().find(|p| p.session == session) {
            Some(p) => match &p.repo {
                Some(r) => format!("{} ({})", p.agent, repo_name(r)),
                None => p.agent.clone(),
            },
            None => fallback.to_string(),
        }
    }

    /// Verilen oturumların boşta durumunu KİLİT DIŞINDA hesaplar (Host ağır disk taraması yapabilir).
    fn idle_snapshot(&self, sessions: Vec<(String, Option<String>)>) -> HashMap<String, bool> {
        sessions
            .into_iter()
            .map(|(s, repo)| {
                let idle = self.host.is_idle(&s, repo.as_deref());
                (s, idle)
            })
            .collect()
    }

    /// `hello`'lu tüm oturumlar ve repo'ları.
    fn hello_sessions(&self) -> Vec<(String, Option<String>)> {
        self.lock().hello.iter().map(|(s, h)| (s.clone(), h.repo.clone())).collect()
    }

    fn new_id(&self) -> String {
        gen_token()[..8].to_string()
    }

    /// Sonuç öğesini kuyruğa ekler; kuyruk doluysa en eski sonucu atar (büyümez).
    fn push_result(st: &mut State, item: Pending) {
        if st.queue.len() >= MAX_QUEUE {
            match st.queue.iter().position(|p| matches!(p, Pending::Result { .. })) {
                Some(i) => {
                    st.queue.remove(i);
                }
                None => return,
            }
        }
        st.queue.push(item);
    }

    /// Kuyruğu işler: kapanmış/`hello`suz alıcıyı bildirir, boşta olana teslim eder, bekleyen sayısını duyurur.
    pub fn tick(&self) {
        // Aşama 1 (kilitli): sınıflandır, teslim edilecekleri kuyruktan çıkar.
        let mut deliveries: Vec<(String, String, Pending)> = Vec::new();
        // Aşama 0: kuyruktaki alıcıların boşta durumu kilit dışında hesaplanır.
        let idle_map = {
            let cands: Vec<(String, Option<String>)> = {
                let st = self.lock();
                let mut v: Vec<(String, Option<String>)> = Vec::new();
                for p in &st.queue {
                    let to = p.to();
                    if !v.iter().any(|(s, _)| s == to) {
                        v.push((to.to_string(), st.hello.get(to).and_then(|h| h.repo.clone())));
                    }
                }
                v
            };
            self.idle_snapshot(cands)
        };
        {
            let mut st = self.lock();
            let peers = self.host.peers();
            let now = Instant::now();
            let items = std::mem::take(&mut st.queue);
            let mut keep: Vec<Pending> = Vec::new();
            let mut failures: Vec<Pending> = Vec::new();
            for item in items {
                let to = item.to().to_string();
                // Yalnızca canlı `hello` bağlantısı olan (ajan çalışıyor) oturuma teslim edilir;
                // aksi hâlde düz bir kabuğa yapıştırılan metin komut olarak çalışırdı.
                let alive = peers.iter().any(|p| p.session == to) && st.hello.contains_key(&to);
                if !alive {
                    let grace = st.opened_at.get(&to).map_or(false, |t| now.duration_since(*t) < self.grace)
                        || st.lost_at.get(&to).map_or(false, |t| now.duration_since(*t) < self.reconnect_grace);
                    if grace {
                        keep.push(item);
                    } else if let Pending::Handoff { h, .. } = &item {
                        failures.push(Pending::Result {
                            to: h.from.clone(),
                            text: format!("[YDevDesk devri {}] ✖ teslim edilemedi: alıcı oturum kapandı", h.id),
                        });
                    }
                    continue;
                }
                // Oturum başına tick'te en fazla bir teslimat; kalanlar sıra bekler.
                if deliveries.iter().any(|(t, _, _)| *t == to) || !idle_map.get(&to).copied().unwrap_or(false) {
                    keep.push(item);
                    continue;
                }
                let text = match &item {
                    Pending::Handoff { h, from_label } => format_delivery(h, from_label),
                    Pending::Result { text, .. } => text.clone(),
                };
                deliveries.push((to, text, item));
            }
            st.queue = keep;
            for f in failures {
                Self::push_result(&mut st, f);
            }
        }
        // Aşama 2 (kilitsiz): gerçek teslimat.
        let mut failed: Vec<Pending> = Vec::new();
        let mut delivered_hops: Vec<(String, u8)> = Vec::new();
        for (to, text, item) in deliveries {
            if self.host.deliver(&to, &text).is_ok() {
                if let Pending::Handoff { h, .. } = &item {
                    delivered_hops.push((to, h.hop));
                }
            } else {
                failed.push(item);
            }
        }
        // Aşama 3 (kilitli): sonuçları işle, temizle, bekleyen sayılarını hesapla.
        let changed = {
            let mut st = self.lock();
            for (to, hop) in delivered_hops {
                st.hop_of.insert(to, hop);
            }
            // Teslim edilemeyenler sıranın başına döner (çifte teslimat yok: önce çıkarılmıştı).
            for item in failed.into_iter().rev() {
                st.queue.insert(0, item);
            }
            // Budama: süresi dolan açılış kayıtları ve artık var olmayan oturumların izleri.
            let now = Instant::now();
            let peers = self.host.peers();
            let live = |s: &str| peers.iter().any(|p| p.session == s);
            let opened: Vec<String> = st.opened_at.keys().cloned().collect();
            st.origin.retain(|_, (_, to)| live(to) || opened.contains(to));
            st.hop_of.retain(|s, _| live(s));
            let grace = self.grace;
            st.opened_at.retain(|_, t| now.duration_since(*t) < grace);
            let rg = self.reconnect_grace;
            st.lost_at.retain(|_, t| now.duration_since(*t) < rg);
            let mut counts: HashMap<String, usize> = HashMap::new();
            for p in &st.queue {
                *counts.entry(p.to().to_string()).or_default() += 1;
            }
            let mut changed: Vec<(String, usize)> = Vec::new();
            for (s, c) in &counts {
                if st.last_pending.get(s) != Some(c) {
                    changed.push((s.clone(), *c));
                }
            }
            for s in st.last_pending.keys() {
                if !counts.contains_key(s) {
                    changed.push((s.clone(), 0));
                }
            }
            st.last_pending = counts;
            changed
        };
        for (s, c) in changed {
            self.host.mark_pending(&s, c);
        }
    }

    fn request(&self, me: &Me, req: Request) -> Response {
        match req {
            Request::Hello { .. } => err("hello zaten yapıldı"),
            Request::List => {
                let idle_map = self.idle_snapshot(self.hello_sessions());
                let st = self.lock();
                // Yalnızca canlı `hello` bağlantısı olan (ajan çalışan) oturumlar listelenir.
                let mut peers: Vec<Peer> =
                    self.merged_peers(&st).into_iter().filter(|p| st.hello.contains_key(&p.session)).collect();
                for p in peers.iter_mut() {
                    p.idle = idle_map.get(&p.session).copied().unwrap_or(false);
                    p.is_self = p.session == me.session;
                }
                Response::Peers { peers }
            }
            Request::Handoff { target, title, task, context } => {
                // Ajan adı küçük harfe çevrilir ve doğrulanır; repo git köküne indirgenir.
                let target = match target {
                    Target::AgentRepo { agent, repo } => {
                        let agent = match agent.map(|a| a.trim().to_lowercase()).filter(|a| !a.is_empty()) {
                            Some(a) if matches!(a.as_str(), "claude" | "agy" | "codex") => Some(a),
                            Some(a) => return err(format!("Geçersiz ajan: {a} (claude, agy veya codex olmalı)")),
                            None => None,
                        };
                        let repo = repo_root(Path::new(&repo)).unwrap_or(repo);
                        Target::AgentRepo { agent, repo }
                    }
                    t => t,
                };
                let idle_map = self.idle_snapshot(self.hello_sessions());
                let mut st = self.lock();
                let hop = match next_hop(st.hop_of.get(&me.session).copied().unwrap_or(0)) {
                    Ok(h) => h,
                    Err(m) => return err(m),
                };
                if st.queue.len() >= MAX_QUEUE {
                    return err("Devir kuyruğu dolu");
                }
                let peers = self.merged_peers(&st);
                // Yalnızca canlı `hello` bağlantısı olan oturumlar hedef olabilir.
                let reachable: Vec<Peer> = peers.iter().filter(|p| st.hello.contains_key(&p.session)).cloned().collect();
                let idle = |s: &str| idle_map.get(s).copied().unwrap_or(false);
                let Some(to) = route(&reachable, &me.session, &target, &idle) else {
                    let what = match &target {
                        Target::AgentRepo { repo, .. } => repo.clone(),
                        Target::Session(s) => s.clone(),
                    };
                    return Response::Ok {
                        text: format!("Alıcı yok: {what} için açık oturum bulunamadı. Açmak için agent_open_session çağır."),
                    };
                };
                let id = self.new_id();
                let to_label = Self::label(&peers, &to, &to);
                let from_label = Self::label(&peers, &me.session, &me.agent);
                st.origin.insert(id.clone(), (me.session.clone(), to.clone()));
                st.queue.push(Pending::Handoff {
                    h: Handoff { id: id.clone(), from: me.session.clone(), to, title: title.clone(), task, context, hop },
                    from_label,
                });
                Response::Ok { text: format!("↪ {to_label} ajanına devredildi: \"{title}\" (teslim bekliyor, id {id})") }
            }
            Request::OpenSession { agent, model, repo, title, task, context } => {
                let model = model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
                if let Some(m) = &model {
                    if !super::core::valid_model(m) {
                        return err(format!("Geçersiz model adı: {m}"));
                    }
                }
                let agent = match agent.map(|a| a.trim().to_lowercase()).filter(|a| !a.is_empty()) {
                    Some(a) if matches!(a.as_str(), "claude" | "agy" | "codex") => Some(a),
                    Some(a) => return err(format!("Geçersiz ajan: {a} (claude, agy veya codex olmalı)")),
                    None => None,
                };
                let rp = Path::new(&repo);
                if !rp.is_absolute() || !rp.is_dir() {
                    return err(format!("repo mutlak yol ve var olan bir dizin olmalı: {repo}"));
                }
                // Ağır işler (Host çağrıları) kilit dışında.
                let (hop, bypass, sender_agent, repo) = {
                    let st = self.lock();
                    let hop = match next_hop(st.hop_of.get(&me.session).copied().unwrap_or(0)) {
                        Ok(h) => h,
                        Err(m) => return err(m),
                    };
                    if st.queue.len() >= MAX_QUEUE {
                        return err("Devir kuyruğu dolu");
                    }
                    let peers = self.merged_peers(&st);
                    let bypass = peers.iter().find(|p| p.session == me.session).map_or(false, |p| p.bypass);
                    let sender_agent = peers
                        .iter()
                        .find(|p| p.session == me.session)
                        .map(|p| p.agent.clone())
                        .unwrap_or_else(|| me.agent.clone());
                    let repo = repo_root(Path::new(&repo)).unwrap_or(repo);
                    (hop, bypass, sender_agent, repo)
                };
                let chosen = choose_agent(
                    agent.as_deref(),
                    self.host.last_agent_in_repo(&repo).as_deref(),
                    self.host.default_handoff_agent().as_deref(),
                    &sender_agent,
                );
                if agent_cmd(&chosen, bypass, model.as_deref()).is_none() {
                    return err(format!("Desteklenmeyen ajan: {chosen}"));
                }
                if !self.host.mcp_ready(&chosen) {
                    return err(format!(
                        "{chosen} ajanında YDevDesk MCP kaydı yok; açılan oturum işi alamaz. \
                         Kullanıcıdan YDevDesk'te Oturum > Ajan Kurulumu (Bilgi Ağı) ile {chosen} için kurulumu yapmasını iste, sonra tekrar dene."
                    ));
                }
                let new_session = match self.host.open_session(&chosen, &repo, bypass, model.as_deref()) {
                    Ok(s) => s,
                    Err(e) => return err(format!("Oturum açılamadı: {e}")),
                };
                let id = self.new_id();
                let mut st = self.lock();
                let peers = self.merged_peers(&st);
                let from_label = Self::label(&peers, &me.session, &me.agent);
                st.opened_at.insert(new_session.clone(), Instant::now());
                st.origin.insert(id.clone(), (me.session.clone(), new_session.clone()));
                st.queue.push(Pending::Handoff {
                    h: Handoff { id: id.clone(), from: me.session.clone(), to: new_session, title: title.clone(), task, context, hop },
                    from_label,
                });
                Response::Ok {
                    text: format!(
                        "↪ Yeni {chosen} oturumu açıldı ({}) ve iş devredildi: \"{title}\" (id {id})",
                        repo_name(&repo)
                    ),
                }
            }
            Request::Done { handoff_id, summary } => {
                let mut st = self.lock();
                let Some((origin, receiver)) = st.origin.get(&handoff_id).cloned() else {
                    return err("bilinmeyen handoff_id");
                };
                if receiver != me.session {
                    return err("Bu devri yalnızca alıcı oturum tamamlayabilir");
                }
                st.origin.remove(&handoff_id);
                // Zincir bitti: bu oturumun hop sayacı sıfırlanır.
                st.hop_of.remove(&me.session);
                let peers = self.merged_peers(&st);
                let by = Self::label(&peers, &me.session, &me.agent);
                Self::push_result(
                    &mut st,
                    Pending::Result { to: origin, text: format_result(&handoff_id, &by, &summary) },
                );
                Response::Ok { text: "Sonuç gönderene iletildi.".into() }
            }
        }
    }

    fn handle(&self, stream: TcpStream) {
        let conn = self.next_conn.fetch_add(1, Ordering::Relaxed);
        let mut me: Option<Me> = None;
        self.serve(stream, conn, &mut me);
        // Bağlantı düştü: bu bağlantının bildirdiği repo bilgisini sil.
        if let Some(m) = me {
            let mut st = self.lock();
            let last = match st.hello.get_mut(&m.session) {
                Some(h) => {
                    h.conns.remove(&conn);
                    h.conns.is_empty()
                }
                None => false,
            };
            if last {
                st.hello.remove(&m.session);
                st.lost_at.insert(m.session.clone(), Instant::now());
            }
        }
    }

    fn serve(&self, stream: TcpStream, conn: u64, me: &mut Option<Me>) {
        // hello için kısa zaman aşımı: doğrulanmamış istemci thread'i tutamaz.
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let Ok(mut writer) = stream.try_clone() else { return };
        let ctl = stream.try_clone().ok();
        let mut reader = BufReader::new(stream);
        let send = |w: &mut TcpStream, r: &Response| -> bool {
            let mut s = serde_json::to_string(r).unwrap_or_default();
            s.push('\n');
            w.write_all(s.as_bytes()).is_ok()
        };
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
                send(&mut writer, &err("Satır çok uzun"));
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
                    let ok = send(&mut writer, &err(format!("Geçersiz istek: {e}")));
                    // Doğrulanmamış istemci bozuk satırla bağlantıyı açık tutamaz.
                    if !ok || me.is_none() {
                        return;
                    }
                    continue;
                }
            };
            let resp = match me.as_ref() {
                None => match req {
                    Request::Hello { token, session, agent, cwd } => {
                        if !ct_eq(&token, &self.token) {
                            send(&mut writer, &err("Geçersiz token"));
                            return;
                        }
                        if !self.host.peers().iter().any(|p| p.session == session) {
                            send(&mut writer, &err("bilinmeyen oturum"));
                            return;
                        }
                        {
                            let mut st = self.lock();
                            let repo = repo_root(Path::new(&cwd));
                            let h = st.hello.entry(session.clone()).or_insert_with(|| HelloInfo {
                                agent: agent.clone(),
                                repo: repo.clone(),
                                conns: HashSet::new(),
                            });
                            h.agent = agent.clone();
                            h.repo = repo;
                            h.conns.insert(conn);
                            st.lost_at.remove(&session);
                        }
                        *me = Some(Me { session, agent });
                        if let Some(c) = &ctl {
                            let _ = c.set_read_timeout(None);
                        }
                        Response::Ok { text: "hazır".into() }
                    }
                    _ => {
                        send(&mut writer, &err("İlk istek hello olmalı"));
                        return;
                    }
                },
                Some(m) => self.request(&m.clone(), req),
            };
            if !send(&mut writer, &resp) {
                return;
            }
        }
    }
}

impl Drop for Broker {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::handoff::client::Client;
    use std::collections::HashSet;
    use std::net::TcpStream;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    #[derive(Default)]
    struct Fake {
        peers: Mutex<Vec<Peer>>,
        idle: Mutex<HashSet<String>>,
        delivered: Mutex<Vec<(String, String)>>,
        opened: Mutex<Vec<(String, String, bool, Option<String>)>>,
        no_mcp: Mutex<HashSet<String>>,
        pending: Mutex<Vec<(String, usize)>>,
        last_agent: Mutex<Option<String>>,
    }
    impl Fake {
        fn add(&self, s: &str, agent: &str, bypass: bool) {
            self.peers.lock().unwrap().push(Peer { session: s.into(), agent: agent.into(), repo: None, bypass, idle: false, is_self: false });
            self.idle.lock().unwrap().insert(s.into());
        }
        fn delivered_to(&self, s: &str) -> Vec<String> {
            self.delivered.lock().unwrap().iter().filter(|(t, _)| t == s).map(|(_, x)| x.clone()).collect()
        }
    }
    impl Host for Fake {
        fn peers(&self) -> Vec<Peer> { self.peers.lock().unwrap().clone() }
        fn is_idle(&self, s: &str, _: Option<&str>) -> bool { self.idle.lock().unwrap().contains(s) }
        fn deliver(&self, s: &str, t: &str) -> Result<(), String> {
            self.delivered.lock().unwrap().push((s.into(), t.into()));
            Ok(())
        }
        fn open_session(&self, a: &str, r: &str, b: bool, m: Option<&str>) -> Result<String, String> {
            self.opened.lock().unwrap().push((a.into(), r.into(), b, m.map(Into::into)));
            Ok("term-handoff-test".into())
        }
        fn mcp_ready(&self, a: &str) -> bool { !self.no_mcp.lock().unwrap().contains(a) }
        fn mark_pending(&self, s: &str, c: usize) { self.pending.lock().unwrap().push((s.into(), c)); }
        fn last_agent_in_repo(&self, _: &str) -> Option<String> { self.last_agent.lock().unwrap().clone() }
        fn default_handoff_agent(&self) -> Option<String> { None }
    }

    struct Env {
        _d: tempfile::TempDir,
        path: std::path::PathBuf,
        repo: std::path::PathBuf,
        host: Arc<Fake>,
        b: Arc<Broker>,
    }

    fn env_with(sessions: &[(&str, &str, bool)]) -> Env {
        let d = tempfile::tempdir().unwrap();
        let repo = d.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let host = Arc::new(Fake::default());
        for (s, a, b) in sessions {
            host.add(s, a, *b);
        }
        let path = d.path().join("handoff.json");
        let b = Broker::start_at(host.clone(), &path).unwrap();
        Env { _d: d, path, repo, host, b }
    }

    fn setup() -> Env {
        env_with(&[("s1", "claude", false)])
    }

    impl Env {
        fn client(&self, s: &str, agent: &str) -> Client {
            Client::connect_at(&self.path, s, agent, &self.repo).unwrap()
        }
        fn repo_s(&self) -> String {
            self.repo.to_string_lossy().into_owned()
        }
    }

    fn handoff_to(c: &mut Client, to: &str) -> Response {
        c.call(&Request::Handoff {
            target: Target::Session(to.into()),
            title: "T".into(),
            task: "görev".into(),
            context: "ctx".into(),
        })
        .unwrap()
    }

    fn id_of(r: &Response) -> String {
        match r {
            Response::Ok { text } => {
                let i = text.find("id ").unwrap() + 3;
                text[i..].trim_end_matches(')').to_string()
            }
            r => panic!("beklenmeyen: {r:?}"),
        }
    }

    fn raw(b: &Broker) -> (TcpStream, BufReader<TcpStream>) {
        let s = TcpStream::connect(("127.0.0.1", b.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let r = BufReader::new(s.try_clone().unwrap());
        (s, r)
    }

    #[test]
    fn hello_then_list_returns_peers() {
        let e = setup();
        let mut c = e.client("s1", "claude");
        match c.call(&Request::List).unwrap() {
            Response::Peers { peers } => {
                assert_eq!(peers.len(), 1);
                assert_eq!(peers[0].repo, Some(e.repo_s()));
                assert!(peers[0].idle, "boşta bildirilmeli");
            }
            r => panic!("beklenmeyen: {r:?}"),
        }
        let r = c.call(&Request::Done { handoff_id: "x".into(), summary: "y".into() }).unwrap();
        assert_eq!(r, Response::Err { message: "bilinmeyen handoff_id".into() });
    }

    #[test]
    fn wrong_token_rejected() {
        let e = setup();
        let (mut s, mut r) = raw(&e.b);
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
        assert!(Client::connect_at(&e.path, "s1", "claude", Path::new("/r")).is_ok());
    }

    fn expect_err_and_eof(payload: &str) {
        let e = setup();
        let (mut s, mut r) = raw(&e.b);
        let t0 = Instant::now();
        writeln!(s, "{payload}").unwrap();
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        assert!(matches!(serde_json::from_str::<Response>(&line).unwrap(), Response::Err { .. }), "{line}");
        line.clear();
        assert_eq!(r.read_line(&mut line).unwrap(), 0, "bağlantı kapanmalı");
        assert!(t0.elapsed() < Duration::from_secs(2), "kapanma zaman aşımına kalmamalı: {:?}", t0.elapsed());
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
        let e = setup();
        let err = Client::connect_at(&e.path, "yok", "claude", Path::new("/r")).err().unwrap();
        assert!(err.contains("bilinmeyen oturum"), "{err}");
    }

    #[test]
    fn oversized_line_rejected() {
        let e = setup();
        let (mut s, mut r) = raw(&e.b);
        let big = vec![b'a'; MAX_LINE_BYTES + 100];
        let _ = s.write_all(&big);
        let _ = s.write_all(b"\n");
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        assert!(line.contains("uzun"), "{line}");
        assert!(Client::connect_at(&e.path, "s1", "claude", Path::new("/r")).is_ok());
    }

    #[test]
    fn handoff_delivered_when_target_idle() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let _b = e.client("b", "codex");
        let r = handoff_to(&mut a, "b");
        assert!(matches!(&r, Response::Ok { text } if text.contains("codex") && text.contains("teslim bekliyor")), "{r:?}");
        e.b.tick();
        let got = e.host.delivered_to("b");
        assert_eq!(got.len(), 1);
        assert!(got[0].contains("görev") && got[0].contains("handoff_done") && got[0].contains(&id_of(&r)), "{}", got[0]);
        e.b.tick();
        assert_eq!(e.host.delivered_to("b").len(), 1, "iki kez teslim edilmemeli");
    }

    #[test]
    fn handoff_waits_while_target_busy() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let _b = e.client("b", "codex");
        e.host.idle.lock().unwrap().remove("b");
        handoff_to(&mut a, "b");
        e.b.tick();
        assert!(e.host.delivered_to("b").is_empty());
        assert_eq!(e.host.pending.lock().unwrap().last(), Some(&("b".to_string(), 1)));
        e.host.idle.lock().unwrap().insert("b".into());
        e.b.tick();
        assert_eq!(e.host.delivered_to("b").len(), 1);
        assert_eq!(e.host.pending.lock().unwrap().last(), Some(&("b".to_string(), 0)));
    }

    #[test]
    fn handoff_by_agent_repo_without_match_says_no_recipient() {
        let e = env_with(&[("a", "claude", false)]);
        let mut a = e.client("a", "claude");
        let r = a
            .call(&Request::Handoff {
                target: Target::AgentRepo { agent: None, repo: e.repo_s() },
                title: "T".into(),
                task: "x".into(),
                context: "".into(),
            })
            .unwrap();
        assert!(matches!(&r, Response::Ok { text } if text.starts_with("Alıcı yok")), "{r:?}");
    }

    #[test]
    fn closed_target_reports_undeliverable() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let _b = e.client("b", "codex");
        let r = handoff_to(&mut a, "b");
        e.host.peers.lock().unwrap().retain(|p| p.session != "b");
        e.b.tick();
        e.b.tick();
        let got = e.host.delivered_to("a");
        assert_eq!(got.len(), 1);
        assert!(got[0].contains("teslim edilemedi") && got[0].contains(&id_of(&r)), "{}", got[0]);
    }

    #[test]
    fn done_routes_result_to_origin() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let mut b = e.client("b", "codex");
        let id = id_of(&handoff_to(&mut a, "b"));
        e.b.tick();
        let r = b.call(&Request::Done { handoff_id: id.clone(), summary: "bitti".into() }).unwrap();
        assert_eq!(r, Response::Ok { text: "Sonuç gönderene iletildi.".into() });
        e.b.tick();
        let got = e.host.delivered_to("a");
        assert_eq!(got.len(), 1);
        assert!(got[0].contains("tamamladı") && got[0].contains("bitti") && got[0].contains(&id), "{}", got[0]);
    }

    #[test]
    fn hop_limit_blocks_fourth_link() {
        let names = ["a", "b", "c", "d", "e"];
        let e = env_with(&names.map(|n| (n, "claude", false)));
        let mut cs: Vec<Client> = names.iter().map(|n| e.client(n, "claude")).collect();
        for i in 0..3 {
            let r = handoff_to(&mut cs[i], names[i + 1]);
            assert!(matches!(r, Response::Ok { .. }), "{r:?}");
            e.b.tick();
        }
        match handoff_to(&mut cs[3], "e") {
            Response::Err { message } => assert!(message.contains('3'), "{message}"),
            r => panic!("beklenmeyen: {r:?}"),
        }
    }

    fn open_req(agent: Option<&str>, repo: &str) -> Request {
        Request::OpenSession {
            agent: agent.map(Into::into),
            model: None,
            repo: repo.into(),
            title: "T".into(),
            task: "görev".into(),
            context: "".into(),
        }
    }

    #[test]
    fn open_session_inherits_sender_bypass() {
        let e = env_with(&[("a", "claude", true)]);
        let mut a = e.client("a", "claude");
        let r = a.call(&open_req(Some("codex"), &e.repo_s())).unwrap();
        assert!(matches!(&r, Response::Ok { text } if text.contains("Yeni codex oturumu")), "{r:?}");
        assert_eq!(e.host.opened.lock().unwrap().clone(), vec![("codex".to_string(), e.repo_s(), true, None)]);
        // Oturum henüz peers'te değil: ek süre boyunca beklenir, hata dönmez.
        e.b.tick();
        assert!(e.host.delivered_to("a").is_empty());
        e.host.add("term-handoff-test", "codex", true);
        // hello yapmadan teslim edilmez; ajan bağlanınca edilir.
        e.b.tick();
        assert!(e.host.delivered_to("term-handoff-test").is_empty());
        let _n = e.client("term-handoff-test", "codex");
        e.b.tick();
        assert_eq!(e.host.delivered_to("term-handoff-test").len(), 1);
    }

    #[test]
    fn open_session_passes_model() {
        let e = env_with(&[("a", "claude", false)]);
        let mut a = e.client("a", "claude");
        let mut req = open_req(Some("agy"), &e.repo_s());
        if let Request::OpenSession { model, .. } = &mut req {
            *model = Some("gemini-4-neon-high".into());
        }
        let r = a.call(&req).unwrap();
        assert!(matches!(&r, Response::Ok { .. }), "{r:?}");
        assert_eq!(e.host.opened.lock().unwrap()[0].3.as_deref(), Some("gemini-4-neon-high"));
        if let Request::OpenSession { model, .. } = &mut req {
            *model = Some("x; rm -rf /".into());
        }
        let r = a.call(&req).unwrap();
        assert!(matches!(&r, Response::Err { message } if message.contains("Geçersiz model")), "{r:?}");
        assert_eq!(e.host.opened.lock().unwrap().len(), 1);
    }

    #[test]
    fn open_session_fails_fast_without_mcp() {
        let e = env_with(&[("a", "claude", true)]);
        e.host.no_mcp.lock().unwrap().insert("agy".into());
        let mut a = e.client("a", "claude");
        let r = a.call(&open_req(Some("agy"), &e.repo_s())).unwrap();
        assert!(matches!(&r, Response::Err { message } if message.contains("MCP kaydı yok")), "{r:?}");
        assert!(e.host.opened.lock().unwrap().is_empty(), "MCP'siz ajan için sekme açılmamalı");
    }

    #[test]
    fn open_session_picks_last_agent_in_repo_when_unspecified() {
        let e = env_with(&[("a", "claude", false)]);
        *e.host.last_agent.lock().unwrap() = Some("agy".into());
        let mut a = e.client("a", "claude");
        a.call(&open_req(None, &e.repo_s())).unwrap();
        assert_eq!(e.host.opened.lock().unwrap()[0].0, "agy");
    }

    #[test]
    fn list_only_hello_peers_and_marks_self() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false), ("sh", "shell", false)]);
        let mut a = e.client("a", "claude");
        let _b = e.client("b", "codex");
        match a.call(&Request::List).unwrap() {
            Response::Peers { peers } => {
                let mut names: Vec<_> = peers.iter().map(|p| (p.session.as_str(), p.is_self)).collect();
                names.sort();
                assert_eq!(names, vec![("a", true), ("b", false)]);
            }
            r => panic!("{r:?}"),
        }
    }

    #[test]
    fn second_connection_close_keeps_hello() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let _b1 = e.client("b", "codex");
        let b2 = e.client("b", "codex");
        drop(b2);
        std::thread::sleep(Duration::from_millis(100));
        let r = handoff_to(&mut a, "b");
        assert!(matches!(&r, Response::Ok { text } if text.contains("teslim bekliyor")), "{r:?}");
        e.b.tick();
        assert_eq!(e.host.delivered_to("b").len(), 1);
    }

    #[test]
    fn lost_hello_gets_reconnect_grace() {
        let d = tempfile::tempdir().unwrap();
        let repo = d.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let host = Arc::new(Fake::default());
        host.add("a", "claude", false);
        host.add("b", "codex", false);
        let path = d.path().join("handoff.json");
        let br = Broker::start_at_grace(host.clone(), &path, Duration::from_millis(300)).unwrap();
        let mut a = Client::connect_at(&path, "a", "claude", &repo).unwrap();
        let b = Client::connect_at(&path, "b", "codex", &repo).unwrap();
        handoff_to(&mut a, "b");
        drop(b);
        std::thread::sleep(Duration::from_millis(50));
        br.tick();
        assert!(host.delivered.lock().unwrap().is_empty(), "ek süre içinde hata verilmemeli");
        // Yeniden bağlanınca teslim edilir.
        let _b2 = Client::connect_at(&path, "b", "codex", &repo).unwrap();
        br.tick();
        assert_eq!(host.delivered_to("b").len(), 1);
    }

    #[test]
    fn lost_hello_fails_after_grace() {
        let d = tempfile::tempdir().unwrap();
        let repo = d.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let host = Arc::new(Fake::default());
        host.add("a", "claude", false);
        host.add("b", "codex", false);
        let path = d.path().join("handoff.json");
        let br = Broker::start_at_grace(host.clone(), &path, Duration::from_millis(100)).unwrap();
        let mut a = Client::connect_at(&path, "a", "claude", &repo).unwrap();
        let b = Client::connect_at(&path, "b", "codex", &repo).unwrap();
        handoff_to(&mut a, "b");
        drop(b);
        std::thread::sleep(Duration::from_millis(200));
        br.tick();
        br.tick();
        assert!(host.delivered_to("a")[0].contains("teslim edilemedi"));
    }

    #[test]
    fn repo_target_normalized_to_git_root() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let sub = e.repo.join("src/deep");
        std::fs::create_dir_all(&sub).unwrap();
        let mut a = e.client("a", "claude");
        let _b = e.client("b", "codex");
        let r = a
            .call(&Request::Handoff {
                target: Target::AgentRepo { agent: Some("CODEX".into()), repo: format!("{}/", sub.display()) },
                title: "T".into(),
                task: "x".into(),
                context: "".into(),
            })
            .unwrap();
        assert!(matches!(&r, Response::Ok { text } if text.contains("teslim bekliyor")), "{r:?}");
        let r = a
            .call(&Request::Handoff {
                target: Target::AgentRepo { agent: Some("bash".into()), repo: e.repo_s() },
                title: "T".into(),
                task: "x".into(),
                context: "".into(),
            })
            .unwrap();
        assert!(matches!(&r, Response::Err { message } if message.contains("Geçersiz ajan")), "{r:?}");
        let r = a.call(&open_req(Some("bash"), &e.repo_s())).unwrap();
        assert!(matches!(&r, Response::Err { message } if message.contains("Geçersiz ajan")), "{r:?}");
    }

    #[test]
    fn peer_without_hello_gets_nothing() {
        let e = env_with(&[("a", "claude", false), ("sh", "shell", false)]);
        let mut a = e.client("a", "claude");
        let r = handoff_to(&mut a, "sh");
        assert!(matches!(&r, Response::Ok { text } if text.starts_with("Alıcı yok")), "{r:?}");
        e.b.tick();
        assert!(e.host.delivered.lock().unwrap().is_empty());
    }

    #[test]
    fn opened_session_without_hello_becomes_undeliverable_after_grace() {
        let d = tempfile::tempdir().unwrap();
        let repo = d.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let host = Arc::new(Fake::default());
        host.add("a", "claude", false);
        let path = d.path().join("handoff.json");
        let b = Broker::start_at_grace(host.clone(), &path, Duration::from_millis(100)).unwrap();
        let mut a = Client::connect_at(&path, "a", "claude", &repo).unwrap();
        a.call(&open_req(Some("codex"), &repo.to_string_lossy())).unwrap();
        host.add("term-handoff-test", "codex", false);
        b.tick();
        assert!(host.delivered.lock().unwrap().is_empty());
        std::thread::sleep(Duration::from_millis(150));
        b.tick();
        b.tick();
        let got = host.delivered_to("a");
        assert_eq!(got.len(), 1);
        assert!(got[0].contains("teslim edilemedi"), "{}", got[0]);
        assert!(host.delivered_to("term-handoff-test").is_empty());
    }

    #[test]
    fn done_only_by_receiver_and_resets_hop() {
        let e = env_with(&[("a", "claude", false), ("b", "codex", false)]);
        let mut a = e.client("a", "claude");
        let mut b = e.client("b", "codex");
        let id = id_of(&handoff_to(&mut a, "b"));
        e.b.tick();
        let r = a.call(&Request::Done { handoff_id: id.clone(), summary: "x".into() }).unwrap();
        assert!(matches!(r, Response::Err { .. }), "{r:?}");
        assert_eq!(e.b.lock().hop_of.get("b"), Some(&1));
        b.call(&Request::Done { handoff_id: id, summary: "x".into() }).unwrap();
        assert_eq!(e.b.lock().hop_of.get("b"), None);
    }

    #[test]
    fn open_session_rejects_bad_repo() {
        let e = env_with(&[("a", "claude", false)]);
        let mut a = e.client("a", "claude");
        for bad in ["goreli/yol", "/olmayan/dizin/xyz"] {
            let r = a.call(&open_req(Some("codex"), bad)).unwrap();
            assert!(matches!(&r, Response::Err { message } if message.contains("dizin")), "{r:?}");
        }
        assert!(e.host.opened.lock().unwrap().is_empty());
    }

    #[test]
    fn endpoint_file_removed_on_shutdown_only_if_ours() {
        let e = setup();
        assert!(e.path.exists());
        e.b.shutdown();
        assert!(!e.path.exists());
        std::fs::write(&e.path, r#"{"port":1,"token":"baska"}"#).unwrap();
        e.b.shutdown();
        assert!(e.path.exists(), "başkasının dosyası silinmemeli");
    }
}
