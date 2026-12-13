//! Gerçek `Host`: `TerminalState` + `AppHandle`.
use super::broker::Host;
use super::core::{agent_cmd, Peer};
use crate::pty::{self, TerminalState};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use crate::agents_sessions::ActiveAgentSession;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub struct AppHost {
    app: AppHandle,
    counter: AtomicU64,
    /// Disk tarama sonucu önbelleği (en az 2 sn).
    cache: Mutex<Option<(Instant, Vec<ActiveAgentSession>)>>,
}

/// Transkript önbelleği ömrü.
const CACHE_TTL: Duration = Duration::from_secs(2);

impl AppHost {
    pub fn new(app: AppHandle) -> Self {
        AppHost { app, counter: AtomicU64::new(0), cache: Mutex::new(None) }
    }
}

/// Repo (veya altındaki dizin) için en yeni oturumun ajanı.
fn newest_agent_under(repo: &str, sessions: &[crate::agents_sessions::ActiveAgentSession]) -> Option<String> {
    sessions
        .iter()
        .filter(|s| s.cwd.as_deref().map_or(false, |c| Path::new(c).starts_with(repo)))
        .min_by_key(|s| s.updated_ago_secs)
        .map(|s| s.agent.clone())
}

/// Transkripte göre ajan boşta mı? İzin sorusunda bekleyen ajan PTY'de sessizdir ama transkriptte
/// "çalışıyor" görünür. Bypass oturumlarında izin sorusu yoktur: yalnızca PTY sessizliği yeter.
/// Eşleşme yoksa ya da repo bilinmiyorsa (bypass değilse) güvenli tarafta kalıp meşgul sayılır.
fn transcript_idle(sessions: &[ActiveAgentSession], agent: &str, repo: Option<&str>, bypass: bool) -> bool {
    if bypass {
        return true;
    }
    let Some(repo) = repo else { return false };
    let mut matched = sessions
        .iter()
        .filter(|s| s.agent == agent && s.cwd.as_deref().map_or(false, |c| Path::new(c).starts_with(repo)))
        .peekable();
    if matched.peek().is_none() {
        return false;
    }
    // `turn_pending` yaşa bakmaz: cevapsız izin sorusu 15 dk sonra da meşgul sayılır.
    !matched.any(|s| s.is_working || s.turn_pending == Some(true))
}

impl AppHost {
    fn sessions_cached(&self) -> Vec<ActiveAgentSession> {
        let mut c = self.cache.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((t, v)) = c.as_ref() {
            if t.elapsed() < CACHE_TTL {
                return v.clone();
            }
        }
        let v = crate::agents_sessions::recent_sessions();
        *c = Some((Instant::now(), v.clone()));
        v
    }
}

impl Host for AppHost {
    fn peers(&self) -> Vec<Peer> {
        let state = self.app.state::<TerminalState>();
        let act = state.activity.lock().unwrap_or_else(|p| p.into_inner());
        act.iter()
            .map(|(id, a)| Peer { session: id.clone(), agent: a.agent.clone(), repo: None, bypass: a.bypass, idle: false, is_self: false })
            .collect()
    }

    fn is_idle(&self, session: &str, repo: Option<&str>) -> bool {
        let (pty_idle, agent, bypass) = {
            let state = self.app.state::<TerminalState>();
            let act = state.activity.lock().unwrap_or_else(|p| p.into_inner());
            match act.get(session) {
                Some(a) => (pty::is_idle(a, Instant::now()), a.agent.clone(), a.bypass),
                None => return false,
            }
        };
        if !pty_idle {
            return false;
        }
        if bypass {
            return true;
        }
        transcript_idle(&self.sessions_cached(), &agent, repo, bypass)
    }

    fn deliver(&self, session: &str, text: &str) -> Result<(), String> {
        let state = self.app.state::<TerminalState>();
        pty::deliver(&state, session, text)
    }

    fn mcp_ready(&self, agent: &str) -> bool {
        match dirs::home_dir() {
            Some(home) => crate::knowledge::agent_setup::mcp_registered(&home, agent),
            None => true, // home bilinmiyorsa engelleme; eski davranış (ek süre sonunda hata) geçerli
        }
    }

    fn open_session(&self, agent: &str, repo: &str, bypass: bool, model: Option<&str>) -> Result<String, String> {
        let init_cmd = agent_cmd(agent, bypass, model).ok_or_else(|| format!("Desteklenmeyen ajan: {agent}"))?;
        let n = self.counter.fetch_add(1, Ordering::Relaxed);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let session_id = format!("term-handoff-{nanos:x}-{n}");
        self.app
            .emit(
                "handoff-open-session",
                serde_json::json!({ "sessionId": session_id, "agent": agent, "cwd": repo, "initCmd": init_cmd }),
            )
            .map_err(|e| e.to_string())?;
        Ok(session_id)
    }

    fn mark_pending(&self, session: &str, count: usize) {
        let _ = self.app.emit("handoff-pending", serde_json::json!({ "sessionId": session, "count": count }));
    }

    fn last_agent_in_repo(&self, repo: &str) -> Option<String> {
        newest_agent_under(repo, &crate::agents_sessions::recent_sessions())
    }

    fn default_handoff_agent(&self) -> Option<String> {
        crate::config::load_app_settings()?
            .get("handoff_default_agent")?
            .as_str()
            .map(str::to_string)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sess(agent: &str, cwd: Option<&str>, ago: u64, working: bool) -> ActiveAgentSession {
        ActiveAgentSession {
            session_id: "x".into(),
            full_session_id: "x".into(),
            agent: agent.into(),
            title: String::new(),
            cwd: cwd.map(Into::into),
            is_active: true,
            is_working: working,
            model: String::new(),
            last_tool: String::new(),
            updated_ago_secs: ago,
            subagent_count: 0,
            turn_pending: None,
        }
    }

    #[test]
    fn newest_agent_under_picks_newest_in_repo() {
        let s = [
            sess("codex", Some("/r/sub"), 50, false),
            sess("agy", Some("/r"), 10, false),
            sess("claude", Some("/baska"), 1, false),
            sess("claude", Some("/rx"), 2, false),
            sess("claude", None, 3, false),
        ];
        assert_eq!(newest_agent_under("/r", &s), Some("agy".into()));
        assert_eq!(newest_agent_under("/yok", &s), None);
    }

    #[test]
    fn stale_pending_turn_is_busy() {
        // 900 sn'den eski, son kaydı tool_use olan transkript: is_working=false ama turn_pending=Some(true).
        let mut s = sess("claude", Some("/r"), 5000, false);
        s.turn_pending = Some(true);
        assert!(!transcript_idle(&[s.clone()], "claude", Some("/r"), false));
        s.turn_pending = Some(false);
        assert!(transcript_idle(&[s], "claude", Some("/r"), false));
    }

    #[test]
    fn transcript_idle_rules() {
        let idle = [sess("claude", Some("/r"), 30, false)];
        let working = [sess("claude", Some("/r/a"), 1, true), sess("claude", Some("/r"), 90, false)];
        assert!(transcript_idle(&idle, "claude", Some("/r"), false));
        assert!(!transcript_idle(&working, "claude", Some("/r"), false));
        // Eşleşme yok / repo bilinmiyor: bypass değilse meşgul.
        assert!(!transcript_idle(&idle, "codex", Some("/r"), false));
        assert!(!transcript_idle(&idle, "claude", None, false));
        // Bypass: izin sorusu yok, yalnızca PTY sessizliği.
        assert!(transcript_idle(&working, "claude", Some("/r"), true));
    }
}
