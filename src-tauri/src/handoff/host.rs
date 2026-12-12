//! Gerçek `Host`: `TerminalState` + `AppHandle`.
use super::broker::Host;
use super::core::{agent_cmd, Peer};
use crate::pty::{self, TerminalState};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

pub struct AppHost {
    app: AppHandle,
    counter: AtomicU64,
}

impl AppHost {
    pub fn new(app: AppHandle) -> Self {
        AppHost { app, counter: AtomicU64::new(0) }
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

impl Host for AppHost {
    fn peers(&self) -> Vec<Peer> {
        let state = self.app.state::<TerminalState>();
        let act = state.activity.lock().unwrap_or_else(|p| p.into_inner());
        act.iter()
            .map(|(id, a)| Peer { session: id.clone(), agent: a.agent.clone(), repo: None, bypass: a.bypass, idle: false })
            .collect()
    }

    fn is_idle(&self, session: &str) -> bool {
        let state = self.app.state::<TerminalState>();
        let act = state.activity.lock().unwrap_or_else(|p| p.into_inner());
        act.get(session).map_or(false, |a| pty::is_idle(a, Instant::now()))
    }

    fn deliver(&self, session: &str, text: &str) -> Result<(), String> {
        let state = self.app.state::<TerminalState>();
        pty::deliver(&state, session, text)
    }

    fn open_session(&self, agent: &str, repo: &str, bypass: bool) -> Result<String, String> {
        let init_cmd = agent_cmd(agent, bypass).ok_or_else(|| format!("Desteklenmeyen ajan: {agent}"))?;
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
