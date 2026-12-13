//! Saf çekirdek: yönlendirme, hop sınırı, mesaj biçimi, ajan seçimi.
use std::path::Path;

/// Devir zincirinde izin verilen en fazla atlama sayısı.
pub const MAX_HOPS: u8 = 3;

/// Çalışan bir ajan oturumu.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Peer {
    pub session: String,
    pub agent: String,
    pub repo: Option<String>,
    pub bypass: bool,
    /// Boşta mı (yalnızca `List` yanıtında broker doldurur).
    #[serde(default)]
    pub idle: bool,
    /// İsteği yapan oturumun kendisi (yalnızca `List` yanıtında).
    #[serde(default)]
    pub is_self: bool,
}

/// Devir hedefi: doğrudan oturum ya da (ajan, repo) çifti.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum Target {
    Session(String),
    AgentRepo { agent: Option<String>, repo: String },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Handoff {
    pub id: String,
    pub from: String,
    pub to: String,
    pub title: String,
    pub task: String,
    pub context: String,
    pub hop: u8,
}

/// Hedef oturumu seçer; gönderen asla seçilmez. Boştakiler önce, sonra ilk eşleşme.
pub fn route(peers: &[Peer], from: &str, target: &Target, idle: &dyn Fn(&str) -> bool) -> Option<String> {
    match target {
        Target::Session(id) => peers
            .iter()
            .find(|p| p.session == *id && p.session != from)
            .map(|p| p.session.clone()),
        Target::AgentRepo { agent, repo } => {
            let cands: Vec<&Peer> = peers
                .iter()
                .filter(|p| p.session != from)
                .filter(|p| p.repo.as_deref().map_or(false, |r| Path::new(r) == Path::new(repo.as_str())))
                .filter(|p| agent.as_deref().map_or(true, |a| p.agent == a))
                .collect();
            cands
                .iter()
                .find(|p| idle(&p.session))
                .or_else(|| cands.first())
                .map(|p| p.session.clone())
        }
    }
}

/// Gönderenin gelen hop değerinden bir sonrakini üretir; sınır aşılırsa hata.
pub fn next_hop(incoming_hop_of_sender: u8) -> Result<u8, String> {
    let n = incoming_hop_of_sender.saturating_add(1);
    if n > MAX_HOPS {
        Err(format!("Devir zinciri sınırı ({}) aşıldı", MAX_HOPS))
    } else {
        Ok(n)
    }
}

/// Hedef ajana girdi olarak gidecek tek blok metin.
pub fn format_delivery(h: &Handoff, from_label: &str) -> String {
    format!(
        "[YDevDesk devri {id}] {from_label} sana bir iş devretti.\nGörev: {title}\n{task}\nBağlam:\n{context}\nİş bitince handoff_done aracını handoff_id=\"{id}\" ve kısa bir özetle çağır.",
        id = h.id,
        title = h.title,
        task = h.task,
        context = h.context,
    )
}

/// Tamamlanma sonucunu gönderene bildiren metin.
pub fn format_result(id: &str, by_label: &str, summary: &str) -> String {
    format!("[YDevDesk devri {id}] ✔ {by_label} tamamladı: {summary}")
}

/// Zincirin ilk "gerçek" komutu: baştaki `cd <dizin> &&` / `pushd <dizin> &&` kısımları atlanır
/// (devam ettirilen oturumlar `cd '/p' && claude --resume X ...` ile başlar). Ayırıcılar `&&`, `||`, `;`, `|`.
pub fn first_command(init_cmd: &str) -> &str {
    let mut rest = init_cmd.trim();
    loop {
        let found = ["&&", "||", ";", "|"]
            .iter()
            .filter_map(|sep| rest.find(sep).map(|i| (i, *sep)))
            .min_by_key(|(i, _)| *i);
        let (seg, after) = match found {
            Some((i, sep)) => (&rest[..i], Some((sep, &rest[i + sep.len()..]))),
            None => (rest, None),
        };
        let word = seg.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
        match after {
            Some(("&&", tail)) if word == "cd" || word == "pushd" => rest = tail.trim_start(),
            _ => return seg,
        }
    }
}

/// Başlangıç komutunun ilk komutunda bypass bayrağı var mı (bypass.ts ile aynı mantık;
/// baştaki `cd`/`pushd` öneki atlanır).
pub fn is_bypass_cmd(init_cmd: &str) -> bool {
    let args: Vec<&str> = first_command(init_cmd).split_whitespace().collect();
    let Some(bin) = args.first() else { return false };
    match *bin {
        "claude" | "agy" => args.contains(&"--dangerously-skip-permissions"),
        "codex" => {
            args.contains(&"--dangerously-bypass-approvals-and-sandbox") || args.contains(&"--yolo")
        }
        _ => false,
    }
}

/// Yukarı doğru `.git` arar; bulunan kök dizini döndürür.
pub fn repo_root(cwd: &Path) -> Option<String> {
    cwd.ancestors()
        .find(|d| d.join(".git").exists())
        .map(|d| d.to_string_lossy().into_owned())
}

fn valid_agent(a: &str) -> bool {
    matches!(a, "claude" | "agy" | "codex")
}

/// Ajan başlatma komutu; bypass ise `src/lib/bypass.ts` bayraklarıyla.
pub fn agent_cmd(agent: &str, bypass: bool, model: Option<&str>) -> Option<String> {
    let flag = match agent {
        "claude" | "agy" => "--dangerously-skip-permissions",
        "codex" => "--dangerously-bypass-approvals-and-sandbox",
        _ => return None,
    };
    let mut cmd = if bypass { format!("{agent} {flag}") } else { agent.to_string() };
    if let Some(m) = model {
        // Kabuğa gider: yalnızca güvenli karakterli adlar (tırnaklama gerekmez).
        if !valid_model(m) {
            return None;
        }
        cmd.push_str(" --model ");
        cmd.push_str(m);
    }
    Some(cmd)
}

/// Model adı: 1-80 karakter, yalnızca harf, rakam ve `.-_:/` (ör. `gemini-4-neon-high`, `opus`).
pub fn valid_model(m: &str) -> bool {
    (1..=80).contains(&m.len()) && m.chars().all(|c| c.is_ascii_alphanumeric() || ".-_:/".contains(c))
}

/// Öncelik: açık istek > repoda son çalışan > varsayılan ayar > gönderen türü. Geçersiz aday atlanır.
pub fn choose_agent(
    explicit: Option<&str>,
    last_in_repo: Option<&str>,
    default_setting: Option<&str>,
    sender_agent: &str,
) -> String {
    [explicit, last_in_repo, default_setting]
        .into_iter()
        .flatten()
        .find(|a| valid_agent(a))
        .unwrap_or(sender_agent)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str, a: &str, r: Option<&str>) -> Peer {
        Peer { session: s.into(), agent: a.into(), repo: r.map(Into::into), bypass: false, idle: false, is_self: false }
    }
    fn tgt(agent: Option<&str>, repo: &str) -> Target {
        Target::AgentRepo { agent: agent.map(Into::into), repo: repo.into() }
    }

    #[test]
    fn route_prefers_idle_peer_in_repo() {
        let peers = [p("s", "claude", Some("/r")), p("a", "claude", Some("/r")), p("b", "claude", Some("/r"))];
        let idle = |id: &str| id == "b";
        assert_eq!(route(&peers, "s", &tgt(None, "/r"), &idle), Some("b".into()));
    }

    #[test]
    fn route_excludes_sender() {
        let peers = [p("s", "claude", Some("/r"))];
        assert_eq!(route(&peers, "s", &tgt(None, "/r"), &|_| true), None);
    }

    #[test]
    fn route_filters_agent_when_given() {
        let peers = [p("s", "claude", Some("/r")), p("a", "codex", Some("/r")), p("b", "agy", Some("/r"))];
        assert_eq!(route(&peers, "s", &tgt(Some("agy"), "/r"), &|_| false), Some("b".into()));
    }

    #[test]
    fn route_repo_compare_ignores_trailing_slash() {
        let peers = [p("s", "claude", Some("/r")), p("a", "codex", Some("/r/x"))];
        assert_eq!(route(&peers, "s", &tgt(None, "/r/x/"), &|_| false), Some("a".into()));
        assert_eq!(route(&peers, "s", &tgt(None, "/r/xy"), &|_| false), None);
    }

    #[test]
    fn route_session_target() {
        let peers = [p("s", "claude", None), p("a", "codex", None)];
        assert_eq!(route(&peers, "s", &Target::Session("a".into()), &|_| false), Some("a".into()));
        assert_eq!(route(&peers, "s", &Target::Session("s".into()), &|_| false), None);
        assert_eq!(route(&peers, "s", &Target::Session("x".into()), &|_| false), None);
    }

    #[test]
    fn next_hop_limit() {
        assert_eq!(next_hop(2), Ok(3));
        assert!(next_hop(3).unwrap_err().contains('3'));
    }

    #[test]
    fn delivery_text_has_id_and_done_instruction() {
        let h = Handoff { id: "h1".into(), from: "s".into(), to: "a".into(), title: "T".into(), task: "yap şunu".into(), context: "ctx".into(), hop: 1 };
        let t = format_delivery(&h, "Claude #1");
        assert!(t.contains("h1") && t.contains("Claude #1") && t.contains("yap şunu") && t.contains("handoff_done"));
        assert!(format_result("h1", "Codex", "bitti").contains("bitti"));
    }

    #[test]
    fn bypass_detection() {
        assert!(is_bypass_cmd("claude --dangerously-skip-permissions"));
        assert!(!is_bypass_cmd("claude"));
        assert!(is_bypass_cmd("codex --yolo"));
        assert!(!is_bypass_cmd("echo x; claude --dangerously-skip-permissions"));
        assert!(is_bypass_cmd("claude 2>&1 --dangerously-skip-permissions"));
        assert!(is_bypass_cmd("cd '/p' && claude --resume X --dangerously-skip-permissions"));
        assert!(is_bypass_cmd("pushd C:\\p && codex --yolo"));
        assert!(!is_bypass_cmd("cd /p && claude --resume X"));
        assert!(!is_bypass_cmd("cd /p && echo hi && claude --dangerously-skip-permissions"));
    }

    #[test]
    fn first_command_skips_cd_prefix() {
        assert_eq!(first_command("cd '/p' && claude --resume X").trim(), "claude --resume X");
        assert_eq!(first_command("cd a && pushd b && agy").trim(), "agy");
        assert_eq!(first_command("claude && cd x").trim(), "claude");
    }

    #[test]
    fn agent_cmd_bypass() {
        assert_eq!(agent_cmd("codex", true, None), Some("codex --dangerously-bypass-approvals-and-sandbox".into()));
        assert_eq!(agent_cmd("claude", true, None), Some("claude --dangerously-skip-permissions".into()));
        assert_eq!(agent_cmd("agy", false, None), Some("agy".into()));
        assert_eq!(agent_cmd("bash", false, None), None);
    }

    #[test]
    fn agent_cmd_model() {
        assert_eq!(
            agent_cmd("agy", true, Some("gemini-4-neon-high")),
            Some("agy --dangerously-skip-permissions --model gemini-4-neon-high".into())
        );
        assert_eq!(agent_cmd("claude", false, Some("opus")), Some("claude --model opus".into()));
        for bad in ["", "a b", "x;rm -rf /", "$(id)", "a'b", &"m".repeat(81)] {
            assert_eq!(agent_cmd("claude", false, Some(bad)), None, "{bad:?} reddedilmeli");
        }
    }

    #[test]
    fn choose_agent_priority() {
        assert_eq!(choose_agent(Some("codex"), Some("agy"), Some("claude"), "claude"), "codex");
        assert_eq!(choose_agent(None, Some("agy"), Some("claude"), "claude"), "agy");
        assert_eq!(choose_agent(None, None, Some("codex"), "claude"), "codex");
        assert_eq!(choose_agent(None, None, None, "agy"), "agy");
        assert_eq!(choose_agent(Some("bash"), Some("agy"), None, "claude"), "agy");
    }

    #[test]
    fn repo_root_finds_git() {
        let d = tempfile::tempdir().unwrap();
        let x = d.path().join("x");
        std::fs::create_dir_all(x.join(".git")).unwrap();
        std::fs::create_dir_all(x.join("a/b")).unwrap();
        assert_eq!(repo_root(&x.join("a/b")), Some(x.to_string_lossy().into_owned()));
    }
}
