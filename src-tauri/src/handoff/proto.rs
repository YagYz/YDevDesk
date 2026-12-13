//! Broker ile MCP istemcisi arasındaki satır tabanlı JSON protokolü.
use super::core::{Peer, Target};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Satır başına en fazla bayt (mcp.rs ile aynı).
pub const MAX_LINE_BYTES: usize = 1 << 20;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Hello { token: String, session: String, agent: String, cwd: String },
    List,
    Handoff { target: Target, title: String, task: String, context: String },
    OpenSession {
        agent: Option<String>,
        /// İsteğe bağlı model (`--model`); eski istemciler göndermez.
        #[serde(default)]
        model: Option<String>,
        repo: String,
        title: String,
        task: String,
        context: String,
    },
    Done { handoff_id: String, summary: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Response {
    Ok { text: String },
    Peers { peers: Vec<Peer> },
    Err { message: String },
}

/// Bağlantı bilgisi dosyasının içeriği.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Endpoint {
    pub port: u16,
    pub token: String,
}

pub fn endpoint_path() -> PathBuf {
    crate::ydevdesk_config_dir().join("handoff.json")
}
