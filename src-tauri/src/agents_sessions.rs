use std::collections::HashMap;
use crate::agents_usage::estimate_agy_transcript_tokens;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct ActiveAgentSession {
    pub session_id: String,
    pub full_session_id: String,
    pub agent: String,
    pub title: String,
    pub cwd: Option<String>,
    pub is_active: bool,
    pub is_working: bool,
    pub model: String,
    pub last_tool: String,
    pub updated_ago_secs: u64,
    pub subagent_count: u32,
    /// Tur işareti, bayatlık sınırı OLMADAN (yalnızca devir güvenliği için; arayüz `is_working` kullanır).
    /// Some(true): son kayıt tur sürüyor / araç onayı bekliyor olabilir.
    #[serde(default)]
    pub turn_pending: Option<bool>,
}


/// Oturum son bu kadar sn içinde yazıldıysa ajan "çalışıyor" sayılır (Claude düşünürken
/// birkaç sn dosyaya yazmayabilir; 2 sn'lik polling ile titremeyi önlemek için 15 sn).
pub const WORKING_SECS: u64 = 15;
/// Oturum son bu kadar sn içinde yazıldıysa "aktif" (boşta ama sıcak) sayılır.
pub const ACTIVE_SECS: u64 = 300;
/// AGY status hook'u bu süreden uzun güncellenmediyse içindeki "working" durumuna güvenilmez.
const AGY_STATUS_STALE_SECS: u64 = 120;
/// Tur işaretine göre "çalışıyor" görünen ama dosyaya hiç yazılmayan (çökmüş/izin bekleyen) oturum
/// bu süreden sonra boşta sayılır.
const TURN_STALE_SECS: u64 = 900;

/// Tur işareti biliniyorsa onu, bilinmiyorsa dosya yazım zamanını kullanır.
fn resolve_working(diff_secs: u64, marker: Option<bool>) -> bool {
    match marker {
        Some(running) => running && diff_secs < TURN_STALE_SECS,
        None => diff_secs < WORKING_SECS,
    }
}

fn user_text_of(v: &serde_json::Value) -> String {
    let Some(c) = v.get("message").and_then(|m| m.get("content")) else { return String::new() };
    if let Some(s) = c.as_str() {
        return s.to_string();
    }
    c.as_array()
        .and_then(|a| a.iter().find_map(|b| b.get("text").and_then(|t| t.as_str())))
        .unwrap_or("")
        .to_string()
}

/// Claude transkriptinin sonundan tur durumunu çıkarır: Some(true) = tur sürüyor, Some(false) = bitti.
fn claude_turn_running_from(tail: &str) -> Option<bool> {
    for line in tail.lines().rev() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        match v.get("type").and_then(|t| t.as_str()) {
            Some("system") => {
                if v.get("subtype").and_then(|t| t.as_str()) == Some("turn_duration") {
                    return Some(false);
                }
            }
            Some("assistant") => {
                let stop = v.get("message").and_then(|m| m.get("stop_reason")).and_then(|r| r.as_str());
                return Some(matches!(stop, None | Some("tool_use")));
            }
            Some("user") => {
                if v.get("isMeta").and_then(|m| m.as_bool()) == Some(true) {
                    continue;
                }
                let t = user_text_of(&v);
                let t = t.trim_start();
                if t.starts_with("[Request interrupted") {
                    return Some(false);
                }
                // Slash komutu / yerel çıktı kayıtları bir tur başlatmaz.
                if t.starts_with("<command-name>") || t.starts_with("<local-command") || t.starts_with("<bash-") {
                    continue;
                }
                return Some(true);
            }
            _ => {}
        }
    }
    None
}

/// AGY transkripti: kullanıcı girdisi / araç sonucu / araç çağrılı yanıt = sürüyor; araçsız nihai yanıt = bitti.
fn agy_turn_running_from(tail: &str) -> Option<bool> {
    for line in tail.lines().rev() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        match v.get("type").and_then(|t| t.as_str()) {
            Some("USER_INPUT") | Some("GENERIC") => return Some(true),
            Some("PLANNER_RESPONSE") => {
                let has_calls = v.get("tool_calls").and_then(|c| c.as_array()).is_some_and(|a| !a.is_empty());
                let done = v.get("status").and_then(|s| s.as_str()).is_none_or(|s| s == "DONE");
                return Some(has_calls || !done);
            }
            _ => {}
        }
    }
    None
}

/// Codex rollout: task_started/turn_started = sürüyor; task_complete/turn_complete/turn_aborted = bitti.
fn codex_turn_running_from(tail: &str) -> Option<bool> {
    for line in tail.lines().rev() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        if v.get("type").and_then(|t| t.as_str()) != Some("event_msg") {
            continue;
        }
        match v.get("payload").and_then(|p| p.get("type")).and_then(|t| t.as_str()) {
            Some("task_started") | Some("turn_started") => return Some(true),
            Some("task_complete") | Some("turn_complete") | Some("turn_aborted") => return Some(false),
            _ => {}
        }
    }
    None
}

fn turn_marker(path: &std::path::Path, diff_secs: u64, f: fn(&str) -> Option<bool>) -> Option<bool> {
    if diff_secs >= TURN_STALE_SECS {
        return None;
    }
    read_tail(path, 512 * 1024).and_then(|t| f(&t))
}

/// Bayatlık sınırı olmayan tur işareti (en çok 2 gün öncesine kadar okunur). Cevapsız izin sorusu
/// 15 dk sonra bile "tur sürüyor" kalır; devir teslimatı bunu meşgul sayar.
const PENDING_MAX_AGE_SECS: u64 = 2 * 24 * 3600;
fn turn_marker_uncapped(path: &std::path::Path, diff_secs: u64, f: fn(&str) -> Option<bool>) -> Option<bool> {
    if diff_secs >= PENDING_MAX_AGE_SECS {
        return None;
    }
    read_tail(path, 512 * 1024).and_then(|t| f(&t))
}

/// Tek bir ajanın canlı telemetri görünümü (ajan durumu sekmesinde sırayla döndürülür).
#[derive(Serialize, Deserialize, Clone)]
pub struct AgentLiveView {
    pub agent: String,
    /// Görünümün ait olduğu oturum (aynı türden birden fazla ajan ayırt edilsin diye).
    pub session_id: String,
    pub title: String,
    pub model: String,
    pub state: String,
    pub used_percentage: f64,
    /// Bağlam penceresinde şu an kullanılan ve toplam token (limit bilinmiyorsa 0).
    pub context_used: u64,
    pub context_limit: u64,
    pub session_cost: f64,
    pub total_input_tokens: u64,
    pub total_output_tokens: u64,
    pub tools_per_minute: u32,
    pub marquee_text: String,
    pub ticker_squares: Vec<String>,
    pub file_heat: Vec<FileHeatItem>,
    pub subagents: Vec<SubagentInfo>,
    pub recent_tools: Vec<RecentToolCall>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SubagentInfo {
    pub name: String,
    pub role: String,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RecentToolCall {
    pub name: String,
    pub timestamp: String,
    pub detail: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct FileHeatItem {
    pub name: String,
    pub count: u32,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct AgentStatus {
    pub model: String,
    pub used_percentage: f64,
    pub context_used: u64,
    pub context_limit: u64,
    pub session_cost: f64,
    pub total_input_tokens: u64,
    pub total_output_tokens: u64,
    pub mode: String,
    pub agent_state: String,
    pub active_sessions_count: usize,
    pub quota_5h_percent: f64,
    pub quota_weekly_percent: f64,
    pub tools_per_minute: u32,
    pub marquee_text: String,
    pub ticker_squares: Vec<String>,
    pub file_heat: Vec<FileHeatItem>, // En çok dokunulan dosyalar
    pub sessions: Vec<ActiveAgentSession>,
    pub subagents: Vec<SubagentInfo>,
    pub recent_tools: Vec<RecentToolCall>,
    /// Aynı anda çalışan ajanların görünümleri (UI 3-5 sn'de bir sırayla gösterir).
    pub agents: Vec<AgentLiveView>,
    /// Her ajan türünün en yeni oturum görünümü (çalışan ya da boşta); Araç Akışı bunları ajana göre gruplar.
    pub flows: Vec<AgentLiveView>,
}


// Büyük transcript dosyalarının tamamını okumamak için mtime önbellekli son bayt okuyucu.
pub(crate) fn read_tail(path: &std::path::Path, max_bytes: u64) -> Option<String> {
    crate::agents::cache::cached_read_tail(path, max_bytes)
}

// Büyük transcript dosyalarının yalnızca başındaki baytları mtime önbelleğiyle okur.
pub(crate) fn read_head(path: &std::path::Path, max_bytes: usize) -> Option<String> {
    crate::agents::cache::cached_read_head(path, max_bytes)
}

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

fn clean_prompt_preview(raw: &str, max_chars: usize) -> String {
    let stripped = raw
        .replace("<USER_REQUEST>", "")
        .replace("</USER_REQUEST>", "");
    let stripped = stripped
        .split("<ADDITIONAL_METADATA>")
        .next()
        .unwrap_or(&stripped);
    let collapsed: String = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        let prefix: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{}…", prefix)
    }
}

pub(crate) fn mtime_ago_secs(path: &std::path::Path, now: std::time::SystemTime) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?;
    now.duration_since(mtime).ok().map(|d| d.as_secs())
}

fn is_uuid_like(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

// Tüm transcript'i satır satır taradığı için (mtime, boyut) değişmedikçe önbellekten döner.
fn extract_agy_subagent_ids(t_path: &std::path::Path) -> std::collections::HashSet<String> {
    static CACHE: std::sync::OnceLock<crate::agents::cache::MtimeCache<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    CACHE
        .get_or_init(crate::agents::cache::MtimeCache::new)
        .get_or_load(t_path, |p| Some(scan_agy_subagent_ids(p)))
        .unwrap_or_default()
}

fn scan_agy_subagent_ids(t_path: &std::path::Path) -> std::collections::HashSet<String> {
    let mut ids = std::collections::HashSet::new();
    let Ok(file) = std::fs::File::open(t_path) else {
        return ids;
    };
    let reader = std::io::BufReader::new(file);
    for line in std::io::BufRead::lines(reader).map_while(Result::ok) {
        if !line.contains("conversationId")
            || (!line.contains("Created the following subagent") && !line.contains("invoke_subagent"))
        {
            continue;
        }
        let mut search_from = 0;
        while let Some(pos) = line[search_from..].find("conversationId") {
            let after_key = &line[search_from + pos + "conversationId".len()..];
            if let Some(colon) = after_key.find(':') {
                let rest = after_key[colon + 1..]
                    .trim_start_matches(|c: char| c.is_whitespace() || c == '\\' || c == '"');
                if let Some(candidate) = rest.get(..36) {
                    if is_uuid_like(candidate) {
                        ids.insert(candidate.to_string());
                    }
                }
            }
            search_from += pos + "conversationId".len();
        }
    }
    ids
}

fn collect_agy_sessions(
    agy_dir: &std::path::Path,
    now: std::time::SystemTime,
    limit: usize,
    keep: &std::collections::HashSet<String>,
) -> (Vec<ActiveAgentSession>, Option<std::path::PathBuf>) {
    let brain_dir = agy_dir.join("brain");
    let mut found = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&brain_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let t_path = path.join(".system_generated").join("logs").join("transcript.jsonl");
                if let Some(diff_secs) = mtime_ago_secs(&t_path, now) {
                    let id = entry.file_name().to_string_lossy().to_string();
                    found.push((diff_secs, id, t_path));
                }
            }
        }
    }
    found.sort_by_key(|s| s.0);

    let mut known_subagents = std::collections::HashSet::new();
    let mut parent_subagent_counts: HashMap<String, u32> = HashMap::new();
    for (_, parent_id, t_path) in &found {
        let mut sub_ids = extract_agy_subagent_ids(t_path);
        sub_ids.remove(parent_id);
        if !sub_ids.is_empty() {
            parent_subagent_counts.insert(parent_id.clone(), sub_ids.len() as u32);
            known_subagents.extend(sub_ids);
        }
    }

    let mut primary_transcript_path: Option<std::path::PathBuf> = None;
    let mut sessions = Vec::new();

    for (diff_secs, full_id, t_path) in found {
        if known_subagents.contains(&full_id) {
            continue;
        }
        // Sınır dolsa da sabitlenmiş oturumlar listede kalır.
        if sessions.len() >= limit && !keep.contains(&full_id) {
            continue;
        }
        let head = read_head(&t_path, 16 * 1024);
        if let Some(ref head_str) = head {
            let starts_with_system_sdk = head_str
                .lines()
                .next()
                .is_some_and(|first| first.contains("SYSTEM_SDK"));
            if starts_with_system_sdk && !head_str.contains("USER_EXPLICIT") {
                continue;
            }
        }
        if primary_transcript_path.is_none() {
            primary_transcript_path = Some(t_path.clone());
        }

        let mut title = String::new();
        if let Some(head_str) = head {
            for line in head_str.lines() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    if v.get("type").and_then(|t| t.as_str()) == Some("USER_INPUT") {
                        if let Some(content) = v.get("content").and_then(|c| c.as_str()) {
                            title = clean_prompt_preview(content, 72);
                            if !title.is_empty() {
                                break;
                            }
                        }
                    }
                }
            }
        }
        if title.is_empty() {
            title = "AGY Oturumu".to_string();
        }
        let subagent_count = *parent_subagent_counts.get(&full_id).unwrap_or(&0);
        let pending = turn_marker_uncapped(&t_path, diff_secs, agy_turn_running_from);
        sessions.push(ActiveAgentSession {
            session_id: short_id(&full_id),
            full_session_id: full_id,
            agent: "agy".to_string(),
            title,
            cwd: None,
            is_active: diff_secs < ACTIVE_SECS,
            is_working: resolve_working(diff_secs, pending.filter(|_| diff_secs < TURN_STALE_SECS)),
            turn_pending: pending,
            model: "AGY".to_string(),
            last_tool: "working".to_string(),
            updated_ago_secs: diff_secs,
            subagent_count,
        });
    }

    (sessions, primary_transcript_path)
}

fn extract_claude_user_text(v: &serde_json::Value) -> Option<String> {
    let msg = v.get("message")?;
    let content = msg.get("content")?;
    if let Some(s) = content.as_str() {
        let c = clean_prompt_preview(s, 72);
        if !c.is_empty() && !c.starts_with('<') {
            return Some(c);
        }
    } else if let Some(arr) = content.as_array() {
        for item in arr {
            if item.get("type").and_then(|t| t.as_str()) == Some("text") {
                if let Some(s) = item.get("text").and_then(|t| t.as_str()) {
                    let c = clean_prompt_preview(s, 72);
                    if !c.is_empty() && !c.starts_with('<') {
                        return Some(c);
                    }
                }
            }
        }
    }
    None
}

fn extract_claude_subagent_parent_id(f_path: &std::path::Path) -> Option<String> {
    let head = read_head(f_path, 4096)?;
    for line in head.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            if let Some(sid) = v.get("sessionId").and_then(|s| s.as_str()) {
                if !sid.is_empty() {
                    return Some(sid.to_string());
                }
            }
        }
    }
    None
}

/// Sınırın ötesindeki dosya, sabitlenmiş bir oturuma ait mi (oturum kimliği dosya adında geçer).
fn keep_file(path: &std::path::Path, keep: &std::collections::HashSet<String>) -> bool {
    if keep.is_empty() {
        return false;
    }
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    keep.iter().any(|k| !k.is_empty() && stem.contains(k.as_str()))
}

fn collect_claude_sessions(home: &std::path::Path, now: std::time::SystemTime, limit: usize, keep: &std::collections::HashSet<String>) -> Vec<ActiveAgentSession> {
    let projects_dir = home.join(".claude").join("projects");
    let mut files = Vec::new();
    let mut subagent_counts: HashMap<String, u32> = HashMap::new();
    if let Ok(proj_entries) = std::fs::read_dir(&projects_dir) {
        for proj in proj_entries.flatten() {
            let p_path = proj.path();
            if p_path.is_dir() {
                if let Ok(sess_entries) = std::fs::read_dir(&p_path) {
                    for s_entry in sess_entries.flatten() {
                        let f_path = s_entry.path();
                        let fname = s_entry.file_name().to_string_lossy().to_string();
                        if fname.ends_with(".jsonl") {
                            if fname.starts_with("agent-") {
                                if let Some(parent_sid) = extract_claude_subagent_parent_id(&f_path) {
                                    *subagent_counts.entry(parent_sid).or_insert(0) += 1;
                                }
                            } else if let Some(diff_secs) = mtime_ago_secs(&f_path, now) {
                                files.push((diff_secs, f_path));
                            }
                        } else if f_path.is_dir() {
                            let sub_dir = f_path.join("subagents");
                            if let Ok(sub_entries) = std::fs::read_dir(&sub_dir) {
                                for sub_entry in sub_entries.flatten() {
                                    let sub_fname = sub_entry.file_name().to_string_lossy().to_string();
                                    if sub_fname.starts_with("agent-") && sub_fname.ends_with(".jsonl") {
                                        let parent_sid = extract_claude_subagent_parent_id(&sub_entry.path())
                                            .unwrap_or_else(|| fname.clone());
                                        *subagent_counts.entry(parent_sid).or_insert(0) += 1;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    files.sort_by_key(|f| f.0);

    let mut sessions = Vec::new();
    for (idx, (diff_secs, f_path)) in files.into_iter().enumerate() {
        if idx >= limit && !keep_file(&f_path, keep) {
            continue;
        }
        let stem = f_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let mut full_id = stem.clone();
        let mut cwd: Option<String> = None;
        let mut title = String::new();
        let mut model = "Claude Code".to_string();

        if let Some(head) = read_head(&f_path, 24 * 1024) {
            for line in head.lines() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    if let Some(sid) = v.get("sessionId").and_then(|s| s.as_str()) {
                        if !sid.is_empty() {
                            full_id = sid.to_string();
                        }
                    }
                    if cwd.is_none() {
                        if let Some(c) = v.get("cwd").and_then(|s| s.as_str()) {
                            if !c.is_empty() {
                                cwd = Some(c.to_string());
                            }
                        }
                    }
                    if let Some(m) = v.get("message").and_then(|m| m.get("model")).and_then(|m| m.as_str()) {
                        model = m.to_string();
                    }
                    if title.is_empty() && v.get("type").and_then(|t| t.as_str()) == Some("user") {
                        if let Some(t) = extract_claude_user_text(&v) {
                            title = t;
                        }
                    }
                }
            }
        }
        // Oturum içinde /model ile değiştirilen model için dosya sonundaki son değeri kullan
        if let Some(tail) = read_tail(&f_path, 128 * 1024) {
            for line in tail.lines().rev() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    if let Some(m) = v.get("message").and_then(|m| m.get("model")).and_then(|m| m.as_str()) {
                        if !m.is_empty() && !m.starts_with('<') {
                            model = m.to_string();
                            break;
                        }
                    }
                }
            }
        }
        if full_id.is_empty() {
            continue;
        }
        if title.is_empty() {
            title = "Claude Code Oturumu".to_string();
        }
        let subagent_count = *subagent_counts.get(&full_id).unwrap_or(&0);
        let pending = turn_marker_uncapped(&f_path, diff_secs, claude_turn_running_from);
        sessions.push(ActiveAgentSession {
            session_id: short_id(&full_id),
            full_session_id: full_id,
            agent: "claude".to_string(),
            title,
            cwd,
            is_active: diff_secs < ACTIVE_SECS,
            is_working: resolve_working(diff_secs, pending.filter(|_| diff_secs < TURN_STALE_SECS)),
            turn_pending: pending,
            model,
            last_tool: "working".to_string(),
            updated_ago_secs: diff_secs,
            subagent_count,
        });
    }
    sessions
}

pub(crate) fn walk_jsonl_depth(
    dir: &std::path::Path,
    depth: usize,
    now: std::time::SystemTime,
    out: &mut Vec<(u64, std::path::PathBuf)>,
) {
    if depth == 0 {
        return;
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                walk_jsonl_depth(&p, depth - 1, now, out);
            } else if p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                if let Some(diff) = mtime_ago_secs(&p, now) {
                    out.push((diff, p));
                }
            }
        }
    }
}

fn collect_codex_sessions(home: &std::path::Path, now: std::time::SystemTime, limit: usize, keep: &std::collections::HashSet<String>) -> Vec<ActiveAgentSession> {
    let codex_dir = home.join(".codex");
    let mut index_titles: HashMap<String, String> = HashMap::new();
    let index_path = codex_dir.join("session_index.jsonl");
    if let Ok(content) = std::fs::read_to_string(&index_path) {
        for line in content.lines() {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                if let (Some(id), Some(name)) = (
                    v.get("id").and_then(|s| s.as_str()),
                    v.get("thread_name").and_then(|s| s.as_str()),
                ) {
                    if !name.trim().is_empty() {
                        index_titles.insert(id.to_string(), clean_prompt_preview(name, 72));
                    }
                }
            }
        }
    }

    let mut files = Vec::new();
    walk_jsonl_depth(&codex_dir.join("sessions"), 4, now, &mut files);
    files.sort_by_key(|f| f.0);

    let mut sessions = Vec::new();
    for (idx, (diff_secs, f_path)) in files.into_iter().enumerate() {
        if idx >= limit && !keep_file(&f_path, keep) {
            continue;
        }
        let mut full_id = String::new();
        let mut cwd: Option<String> = None;
        let mut title = String::new();
        let mut model = "Codex".to_string();

        if let Some(head) = read_head(&f_path, 32 * 1024) {
            for line in head.lines() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    let kind = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
                    if kind == "session_meta" {
                        if let Some(payload) = v.get("payload") {
                            if let Some(id) = payload.get("id").or_else(|| payload.get("session_id")).and_then(|s| s.as_str()) {
                                full_id = id.to_string();
                            }
                            if let Some(c) = payload.get("cwd").and_then(|s| s.as_str()) {
                                if !c.is_empty() {
                                    cwd = Some(c.to_string());
                                }
                            }
                            if let Some(m) = payload.get("model_provider").and_then(|s| s.as_str()) {
                                model = format!("Codex ({})", m);
                            }
                        }
                    } else if kind == "turn_context" {
                        if let Some(m) = v.get("payload").and_then(|p| p.get("model")).and_then(|m| m.as_str()) {
                            model = m.to_string();
                        }
                    } else if title.is_empty() && kind == "event_msg" {
                        if let Some(payload) = v.get("payload") {
                            if payload.get("type").and_then(|t| t.as_str()) == Some("user_message") {
                                if let Some(msg) = payload.get("message").and_then(|s| s.as_str()) {
                                    title = clean_prompt_preview(msg, 72);
                                }
                            }
                        }
                    }
                }
            }
        }

        if full_id.is_empty() {
            // Dosya adından UUID çıkar (rollout-...-<uuid>.jsonl)
            if let Some(stem) = f_path.file_stem().and_then(|s| s.to_str()) {
                if let Some(idx) = stem.len().checked_sub(36) {
                    if let Some(tail) = stem.get(idx..) {
                        full_id = tail.to_string();
                    }
                }
            }
        }
        if full_id.is_empty() {
            continue;
        }
        if let Some(idx_title) = index_titles.get(&full_id) {
            title = idx_title.clone();
        }
        if title.is_empty() {
            title = "Codex Oturumu".to_string();
        }

        let pending = turn_marker_uncapped(&f_path, diff_secs, codex_turn_running_from);
        sessions.push(ActiveAgentSession {
            session_id: short_id(&full_id),
            full_session_id: full_id,
            agent: "codex".to_string(),
            title,
            cwd,
            is_active: diff_secs < ACTIVE_SECS,
            is_working: resolve_working(diff_secs, pending.filter(|_| diff_secs < TURN_STALE_SECS)),
            turn_pending: pending,
            model,
            last_tool: "working".to_string(),
            updated_ago_secs: diff_secs,
            subagent_count: 0,
        });
    }
    sessions
}

// 5. Antigravity, Claude Code ve Codex Ajan Durumu, Telemetri ve Oturum Verisini Okuma
// ---- Claude Code odak oturumu telemetrisi -------------------------------------------------
// Claude jsonl'inde aynı message.id birden çok kayıtta tekrarlanır (içerik bloğu başına).
// Son görülen usage değeri esas alınır; dosya artımlı okunur (offset önbelleği), böylece
// 2 sn'lik pollingde sadece eklenen baytlar işlenir.
#[derive(Default)]
struct ClaudeAgg {
    offset: u64,
    // message.id -> (fresh_input, output, cost)
    per_msg: HashMap<String, (u64, u64, f64)>,
    input: u64,
    output: u64,
    cost: f64,
    last_ctx: u64,
    model: String,
    // Claude Code'un kendi `cost-state.totalCostUSD` değeri ve o andaki yerel hesabımız (çapa).
    anchor_total: Option<f64>,
    anchor_computed: f64,
}

static CLAUDE_AGG: std::sync::OnceLock<std::sync::Mutex<HashMap<std::path::PathBuf, ClaudeAgg>>> =
    std::sync::OnceLock::new();

struct FocusTelemetry {
    model: String,
    input: u64,
    output: u64,
    cost: f64,
    used_percentage: f64,
    context_used: u64,
    context_limit: u64,
    recent_tools: Vec<RecentToolCall>,
    ticker: Vec<String>,
    files: HashMap<String, u32>,
    tool_times: Vec<i64>,
}

fn find_claude_session_file(home: &std::path::Path, session_id: &str) -> Option<std::path::PathBuf> {
    let name = format!("{}.jsonl", session_id);
    for proj in std::fs::read_dir(home.join(".claude").join("projects")).ok()?.flatten() {
        let candidate = proj.path().join(&name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn claude_aggregate(path: &std::path::Path) -> Option<(String, u64, u64, f64, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    let len = std::fs::metadata(path).ok()?.len();
    let cache = CLAUDE_AGG.get_or_init(Default::default);
    let mut map = cache.lock().ok()?;
    if map.len() > 16 && !map.contains_key(path) {
        map.clear();
    }
    let agg = map.entry(path.to_path_buf()).or_default();
    if len < agg.offset {
        *agg = ClaudeAgg::default();
    }
    if len > agg.offset {
        let mut f = std::fs::File::open(path).ok()?;
        f.seek(SeekFrom::Start(agg.offset)).ok()?;
        let mut buf = Vec::new();
        f.take(len - agg.offset).read_to_end(&mut buf).ok()?;
        // Yalnızca tamamlanmış satırları işle; yarım satır sonraki turda okunur.
        let end = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1).unwrap_or(0);
        for line in String::from_utf8_lossy(&buf[..end]).lines() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
            if v.get("type").and_then(|t| t.as_str()) == Some("cost-state") {
                if let Some(total) = v.get("totalCostUSD").and_then(|c| c.as_f64()) {
                    agg.anchor_total = Some(total);
                    agg.anchor_computed = agg.cost;
                }
                continue;
            }
            if v.get("type").and_then(|t| t.as_str()) != Some("assistant") {
                continue;
            }
            let Some(rec) = v.get("message").and_then(crate::agents_usage::parse_claude_usage) else { continue };
            if !rec.model.is_empty() && !rec.model.starts_with('<') {
                agg.model = rec.model.clone();
            }
            if rec.is_empty() {
                continue;
            }
            let (fresh, out, cost) = (rec.fresh_input(), rec.output, rec.cost_usd());
            if let Some(old) = agg.per_msg.insert(rec.id.clone(), (fresh, out, cost)) {
                agg.input -= old.0;
                agg.output -= old.1;
                agg.cost -= old.2;
            }
            agg.input += fresh;
            agg.output += out;
            agg.cost += cost;
            agg.last_ctx = rec.prompt_tokens();
        }
        agg.offset += end as u64;
    }
    Some((agg.model.clone(), agg.input, agg.output, claude_anchored_cost(agg), agg.last_ctx))
}

/// Transkriptten hesaplanan maliyet, düşünme token'ları/arka plan çağrıları gibi kayıtlara yansımayan
/// harcamaları kaçırır. Claude Code'un son `totalCostUSD` değerini çapa alır, sonrasını aynı oranla ölçekler.
fn claude_anchored_cost(agg: &ClaudeAgg) -> f64 {
    match agg.anchor_total {
        Some(total) => {
            let factor = if agg.anchor_computed > 0.0 {
                (total / agg.anchor_computed).clamp(1.0, 1.25)
            } else {
                1.0
            };
            total + (agg.cost - agg.anchor_computed).max(0.0) * factor
        }
        None => agg.cost,
    }
}

fn claude_tool_detail(name: &str, input: Option<&serde_json::Value>) -> (String, Option<String>) {
    let s = |k: &str| input.and_then(|i| i.get(k)).and_then(|v| v.as_str()).map(|v| v.to_string());
    let clip = |t: String| -> String {
        let one: String = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if one.chars().count() > 80 {
            format!("{}…", one.chars().take(79).collect::<String>())
        } else {
            one
        }
    };
    match name {
        "Bash" => (clip(s("description").or_else(|| s("command")).unwrap_or_else(|| "Komut yürütüldü".into())), None),
        "Read" | "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
            let raw = s("file_path").or_else(|| s("notebook_path")).unwrap_or_else(|| "dosya".into());
            let file = raw.rsplit('/').next().unwrap_or(&raw).to_string();
            (file.clone(), Some(file))
        }
        "Grep" | "Glob" => (clip(s("pattern").unwrap_or_default()), None),
        "WebSearch" => (clip(s("query").unwrap_or_default()), None),
        "WebFetch" => (clip(s("url").unwrap_or_default()), None),
        "Task" | "Agent" => (clip(s("description").unwrap_or_default()), None),
        _ => ("İşlem yapıldı".to_string(), None),
    }
}

// Bağlam penceresi: 5.x ailesi, Opus 4.6+ ve Sonnet 4.6 için 1M; Haiku 4.5 ve eski modeller 200K.
fn claude_context_window(model: &str) -> u64 {
    let m = model.to_lowercase();
    let one_million = m.contains("[1m]")
        || m.contains("fable")
        || m.contains("mythos")
        || ["opus-5", "sonnet-5", "haiku-5", "opus-4-6", "opus-4-7", "opus-4-8", "sonnet-4-6"]
            .iter()
            .any(|k| m.contains(k));
    if one_million { 1_000_000 } else { 200_000 }
}

fn claude_focus_telemetry(path: &std::path::Path) -> Option<FocusTelemetry> {
    let (model, input, output, cost, last_ctx) = claude_aggregate(path)?;
    let window = claude_context_window(&model);
    let used_percentage = ((last_ctx as f64 / window as f64) * 100.0).min(100.0);

    let mut recent_tools = Vec::new();
    let mut ticker = Vec::new();
    let mut files: HashMap<String, u32> = HashMap::new();
    let mut tool_times: Vec<i64> = Vec::new();
    if let Some(tail) = read_tail(path, 512 * 1024) {
        for line in tail.lines().rev().take(200) {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
            if v.get("type").and_then(|t| t.as_str()) != Some("assistant") {
                continue;
            }
            let ts = v.get("timestamp").and_then(|t| t.as_str()).unwrap_or("").to_string();
            let Some(blocks) = v.get("message").and_then(|m| m.get("content")).and_then(|c| c.as_array()) else {
                continue;
            };
            for b in blocks.iter().rev() {
                if b.get("type").and_then(|t| t.as_str()) != Some("tool_use") {
                    continue;
                }
                let name = b.get("name").and_then(|n| n.as_str()).unwrap_or("tool").to_string();
                let (detail, file) = claude_tool_detail(&name, b.get("input"));
                if let Some(t) = parse_iso_epoch(&ts) {
                    tool_times.push(t);
                }
                if let Some(f) = file {
                    *files.entry(f).or_insert(0) += 1;
                }
                if ticker.len() < 60 {
                    ticker.push(name.clone());
                }
                if recent_tools.len() < 8 {
                    recent_tools.push(RecentToolCall { name, timestamp: ts.clone(), detail });
                }
            }
            if ticker.len() >= 60 {
                break;
            }
        }
    }
    Some(FocusTelemetry { model, input, output, cost, used_percentage, context_used: last_ctx, context_limit: window, recent_tools, ticker, files, tool_times })
}

// "2026-11-22T19:14:51.893Z" -> unix epoch saniyesi (chrono bağımlılığı olmadan).
fn parse_iso_epoch(ts: &str) -> Option<i64> {
    let b = ts.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') {
        return None;
    }
    let num = |r: std::ops::Range<usize>| ts.get(r)?.parse::<i64>().ok();
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hh, mm, ss) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // Howard Hinnant days_from_civil
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + hh * 3600 + mm * 60 + ss)
}

fn json_command_string(v: &serde_json::Value) -> Option<String> {
    match v {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Array(a) => {
            let parts: Vec<&str> = a.iter().filter_map(|x| x.as_str()).collect();
            if parts.len() >= 3 && (parts[1] == "-lc" || parts[1] == "-c") {
                Some(parts[2..].join(" "))
            } else if parts.is_empty() {
                None
            } else {
                Some(parts.join(" "))
            }
        }
        _ => None,
    }
}

fn clip_one_line(t: &str, max: usize) -> String {
    let one: String = t.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() > max {
        format!("{}…", one.chars().take(max.saturating_sub(1)).collect::<String>())
    } else {
        one
    }
}

// apply_patch gövdesinden dokunulan dosya adları ("*** Update File: path" vb.)
fn patch_files(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| {
            ["*** Update File: ", "*** Add File: ", "*** Delete File: "]
                .iter()
                .find_map(|p| l.strip_prefix(p))
        })
        .map(|p| p.trim().rsplit('/').next().unwrap_or(p).to_string())
        .collect()
}

// Codex: oturum jsonl dosyasının sonundan token_count + araç çağrıları.
// token_count.total_token_usage kümülatif olduğundan son kayıt yeterli (artımlı okuma gerekmez).
fn codex_focus_telemetry(path: &std::path::Path) -> Option<FocusTelemetry> {
    let tail = read_tail(path, 1024 * 1024)?;
    let mut model = String::new();
    let mut usage: Option<(u64, u64, u64)> = None; // (input, cached, output)
    let mut used_percentage = 0.0;
    let (mut context_used, mut context_limit) = (0u64, 0u64);
    let mut recent_tools = Vec::new();
    let mut ticker = Vec::new();
    let mut files: HashMap<String, u32> = HashMap::new();
    let mut tool_times: Vec<i64> = Vec::new();

    for line in tail.lines().rev() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        let top = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let Some(p) = v.get("payload") else { continue };
        let ptype = p.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let ts = v.get("timestamp").and_then(|t| t.as_str()).unwrap_or("").to_string();

        if model.is_empty() {
            if top == "turn_context" {
                if let Some(m) = p.get("model").and_then(|m| m.as_str()) {
                    model = m.to_string();
                }
            } else if ptype == "thread_settings_applied" {
                if let Some(m) = p.get("thread_settings").and_then(|t| t.get("model")).and_then(|m| m.as_str()) {
                    model = m.to_string();
                }
            }
        }

        if usage.is_none() && top == "event_msg" && ptype == "token_count" {
            if let Some(info) = p.get("info") {
                if let Some(u) = info.get("total_token_usage") {
                    let n = |k: &str| u.get(k).and_then(|x| x.as_u64()).unwrap_or(0);
                    usage = Some((n("input_tokens"), n("cached_input_tokens"), n("output_tokens")));
                }
                let window = info.get("model_context_window").and_then(|w| w.as_u64()).unwrap_or(0);
                let last_in = info
                    .get("last_token_usage")
                    .and_then(|u| u.get("input_tokens"))
                    .and_then(|x| x.as_u64())
                    .unwrap_or(0);
                if window > 0 {
                    used_percentage = ((last_in as f64 / window as f64) * 100.0).min(100.0);
                    context_used = last_in;
                    context_limit = window;
                }
            }
        }

        if top == "response_item"
            && matches!(ptype, "function_call" | "custom_tool_call" | "local_shell_call")
            && recent_tools.len() < 8
        {
            let name = match ptype {
                "local_shell_call" => "shell".to_string(),
                _ => p.get("name").and_then(|n| n.as_str()).unwrap_or("tool").to_string(),
            };
            let args: Option<serde_json::Value> = p
                .get("arguments")
                .and_then(|a| a.as_str())
                .and_then(|s| serde_json::from_str(s).ok());
            let raw_input = p.get("input").and_then(|i| i.as_str()).map(|s| s.to_string())
                .or_else(|| args.as_ref().and_then(|a| a.get("input")).and_then(|i| i.as_str()).map(|s| s.to_string()));
            let mut detail = "İşlem yapıldı".to_string();
            if let Some(text) = raw_input.as_deref().filter(|t| t.contains("*** ")) {
                let names = patch_files(text);
                if let Some(first) = names.first() {
                    detail = first.clone();
                }
                for n in names {
                    *files.entry(n).or_insert(0) += 1;
                }
            } else if let Some(cmd) = p
                .get("action")
                .and_then(|a| a.get("command"))
                .or_else(|| args.as_ref().and_then(|a| a.get("command").or_else(|| a.get("cmd"))))
                .and_then(json_command_string)
            {
                detail = clip_one_line(&cmd, 80);
            }
            if let Some(t) = parse_iso_epoch(&ts) {
                tool_times.push(t);
            }
            if ticker.len() < 60 {
                ticker.push(name.clone());
            }
            recent_tools.push(RecentToolCall { name, timestamp: ts, detail });
        }
    }

    let (inp, cached, out) = usage.unwrap_or((0, 0, 0));
    let uncached = inp.saturating_sub(cached);
    Some(FocusTelemetry {
        model,
        input: uncached,
        output: out,
        cost: crate::agents_usage::codex_cost_usd(uncached, cached, out),
        used_percentage,
        context_used,
        context_limit,
        recent_tools,
        ticker,
        files,
        tool_times,
    })
}

fn find_codex_session_file(home: &std::path::Path, session_id: &str) -> Option<std::path::PathBuf> {
    let mut files = Vec::new();
    walk_jsonl_depth(&home.join(".codex").join("sessions"), 4, std::time::SystemTime::now(), &mut files);
    files
        .into_iter()
        .find(|(_, p)| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.contains(session_id)))
        .map(|(_, p)| p)
}

fn read_caveman_mode(home: &std::path::Path) -> String {
    std::fs::read_to_string(home.join(".claude").join(".caveman-active"))
        .ok()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "NORMAL".to_string())
}

struct AgyStatusFile {
    model: String,
    used_percentage: f64,
    context_limit: u64,
    input: u64,
    output: u64,
    agent_state: String,
    subagents: Vec<SubagentInfo>,
    quota_5h: f64,
    quota_weekly: f64,
    conv_id: Option<String>,
    age_secs: u64,
}

fn clone_agy_status(s: &AgyStatusFile) -> AgyStatusFile {
    AgyStatusFile {
        model: s.model.clone(),
        used_percentage: s.used_percentage,
        context_limit: s.context_limit,
        input: s.input,
        output: s.output,
        agent_state: s.agent_state.clone(),
        subagents: s.subagents.clone(),
        quota_5h: s.quota_5h,
        quota_weekly: s.quota_weekly,
        conv_id: s.conv_id.clone(),
        age_secs: s.age_secs,
    }
}

fn read_agy_status_file(agy_dir: &std::path::Path, now: std::time::SystemTime) -> Option<AgyStatusFile> {
    let status_path = agy_dir.join("status.json");
    let cache_path = agy_dir.join("cache").join("last_statusline.json");
    let mtime_of = |p: &std::path::Path| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    let (path, mtime) = match (mtime_of(&status_path), mtime_of(&cache_path)) {
        (Some(sm), Some(cm)) => {
            if sm >= cm { (status_path, sm) } else { (cache_path, cm) }
        }
        (Some(sm), None) => (status_path, sm),
        (None, Some(cm)) => (cache_path, cm),
        (None, None) => return None,
    };
    parse_agy_status(&path, mtime, now)
}

/// Oturum başına hook anlık görüntüsü (cache/statusline/<konuşma-id>.json). Global dosyanın
/// aksine başka bir oturumun yazımıyla ezilmez.
fn read_agy_conv_status(agy_dir: &std::path::Path, conv_id: &str, now: std::time::SystemTime) -> Option<AgyStatusFile> {
    if !is_uuid_like(conv_id) {
        return None;
    }
    let path = agy_dir.join("cache").join("statusline").join(format!("{conv_id}.json"));
    let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok()?;
    parse_agy_status(&path, mtime, now)
}

fn parse_agy_status(path: &std::path::Path, mtime: std::time::SystemTime, now: std::time::SystemTime) -> Option<AgyStatusFile> {
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    let cw = v.get("context_window");
    let quota_of = |k: &str| {
        v.get("quota")
            .and_then(|q| q.get(k))
            .and_then(|q| q.get("remaining_fraction"))
            .and_then(|f| f.as_f64())
            .map(|f| (f * 100.0).round())
            .unwrap_or(100.0)
    };
    let subagents = v
        .get("subagents")
        .and_then(|arr| arr.as_array())
        .map(|subs| {
            subs.iter()
                .map(|s| SubagentInfo {
                    name: s.get("name").and_then(|n| n.as_str()).unwrap_or("agent").to_string(),
                    role: s.get("role").and_then(|r| r.as_str()).unwrap_or("").to_string(),
                    status: s.get("status").and_then(|st| st.as_str()).unwrap_or("idle").to_string(),
                })
                .collect()
        })
        .unwrap_or_default();
    Some(AgyStatusFile {
        model: v
            .get("model")
            .and_then(|m| m.get("display_name").or_else(|| m.get("id")))
            .and_then(|s| s.as_str())
            .unwrap_or("AGY")
            .to_string(),
        used_percentage: cw.and_then(|c| c.get("used_percentage")).and_then(|p| p.as_f64()).unwrap_or(0.0),
        context_limit: cw.and_then(|c| c.get("context_window_size")).and_then(|t| t.as_u64()).unwrap_or(0),
        input: cw.and_then(|c| c.get("total_input_tokens")).and_then(|t| t.as_u64()).unwrap_or(0),
        output: cw.and_then(|c| c.get("total_output_tokens")).and_then(|t| t.as_u64()).unwrap_or(0),
        agent_state: v.get("agent_state").and_then(|s| s.as_str()).unwrap_or("idle").to_string(),
        subagents,
        quota_5h: quota_of("gemini-5h"),
        quota_weekly: quota_of("gemini-weekly"),
        conv_id: v
            .get("conversation_id")
            .or_else(|| v.get("session_id"))
            .and_then(|s| s.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
        age_secs: now.duration_since(mtime).map(|d| d.as_secs()).unwrap_or(u64::MAX),
    })
}

// AGY transcript'inden son araç çağrıları, ticker, dosya ısısı ve zaman damgaları.
fn agy_tools_telemetry(t_path: &std::path::Path) -> FocusTelemetry {
    let mut t = FocusTelemetry {
        model: String::new(),
        input: 0,
        output: 0,
        cost: 0.0,
        used_percentage: 0.0,
        context_used: 0,
        context_limit: 0,
        recent_tools: Vec::new(),
        ticker: Vec::new(),
        files: HashMap::new(),
        tool_times: Vec::new(),
    };
    let Some(content) = read_tail(t_path, 512 * 1024) else { return t };
    for line in content.lines().rev().take(100) {
        if let Ok(entry) = serde_json::from_str::<serde_json::Value>(line) {
            if let Some(calls) = entry.get("tool_calls").and_then(|c| c.as_array()) {
                let created_at = entry.get("created_at").and_then(|t| t.as_str()).unwrap_or("").to_string();
                for call in calls {
                    let name = call.get("name").and_then(|n| n.as_str()).unwrap_or("tool").to_string();
                    if let Some(ts) = parse_iso_epoch(&created_at) {
                        t.tool_times.push(ts);
                    }
                    t.ticker.push(name.clone());

                    let args_obj = call.get("args");
                    let parsed_args = call
                        .get("argumentsJson")
                        .and_then(|a| a.as_str())
                        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok());
                    let get_field = |k: &str| -> Option<String> {
                        if let Some(v) = args_obj.and_then(|o| o.get(k)).and_then(|val| val.as_str()) {
                            return Some(v.trim_matches('"').to_string());
                        }
                        if let Some(v) = parsed_args.as_ref().and_then(|o| o.get(k)).and_then(|val| val.as_str()) {
                            return Some(v.trim_matches('"').to_string());
                        }
                        None
                    };
                    let detail = match name.as_str() {
                        "run_command" => get_field("toolSummary")
                            .or_else(|| get_field("CommandLine"))
                            .unwrap_or_else(|| "Komut yürütüldü".to_string()),
                        "read_file" | "edit_file" | "write_file" => {
                            let raw_path = get_field("Path").unwrap_or_else(|| "dosya".to_string());
                            let filename = raw_path.split('/').last().unwrap_or(&raw_path).to_string();
                            *t.files.entry(filename.clone()).or_insert(0) += 1;
                            filename
                        }
                        "search_web" => get_field("query").unwrap_or_else(|| "Web araması".to_string()),
                        _ => "İşlem yapıldı".to_string(),
                    };
                    if t.recent_tools.len() < 8 {
                        t.recent_tools.push(RecentToolCall { name, timestamp: created_at.clone(), detail });
                    }
                }
            }
        }
        if t.ticker.len() >= 60 {
            break;
        }
    }
    t
}

fn make_view(
    agent: &str,
    session: &ActiveAgentSession,
    model: String,
    tel: FocusTelemetry,
    state: &str,
    subagents: Vec<SubagentInfo>,
    now_epoch: i64,
) -> AgentLiveView {
    let marquee_text = tel
        .recent_tools
        .first()
        .map(|t| format!("Ajan Aktif: {} → {}", t.name, t.detail))
        .unwrap_or_else(|| "YDevDesk hazır.".to_string());
    let mut file_heat: Vec<FileHeatItem> = tel
        .files
        .into_iter()
        .map(|(name, count)| FileHeatItem { name, count })
        .collect();
    file_heat.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
    file_heat.truncate(5);
    AgentLiveView {
        agent: agent.to_string(),
        session_id: session.full_session_id.clone(),
        title: session.title.clone(),
        model,
        state: state.to_string(),
        used_percentage: tel.used_percentage,
        context_used: tel.context_used,
        context_limit: tel.context_limit,
        session_cost: (tel.cost * 1000.0).round() / 1000.0,
        total_input_tokens: tel.input,
        total_output_tokens: tel.output,
        tools_per_minute: tel
            .tool_times
            .iter()
            .filter(|t| (-5..=60).contains(&(now_epoch - **t)))
            .count() as u32,
        marquee_text,
        ticker_squares: tel.ticker,
        file_heat,
        subagents,
        recent_tools: tel.recent_tools,
    }
}

fn build_agy_view(
    session: &ActiveAgentSession,
    transcript: &std::path::Path,
    status: Option<&AgyStatusFile>,
    now_epoch: i64,
) -> AgentLiveView {
    // `status` yalnızca bu oturuma ait olmalı (oturum başına dosya ya da id'si eşleşen global dosya).
    let matched = status.is_some_and(|st| st.conv_id.as_deref().is_none_or(|id| id == session.full_session_id));
    let mut tel = agy_tools_telemetry(transcript);
    let model = status
        .filter(|_| matched)
        .map(|s| s.model.clone())
        .unwrap_or_else(|| session.model.clone());
    let mut subagents = Vec::new();
    let mut hook_working = false;
    match status.filter(|_| matched) {
        Some(st) => {
            tel.used_percentage = st.used_percentage;
            tel.context_limit = st.context_limit;
            tel.context_used = ((st.used_percentage / 100.0) * st.context_limit as f64).round() as u64;
            tel.input = st.input;
            tel.output = st.output;
            subagents = st.subagents.clone();
            // Hook güncellemeyi bıraktıysa "working" sonsuza kadar takılı kalmasın.
            hook_working = st.agent_state == "working" && st.age_secs <= AGY_STATUS_STALE_SECS;
        }
        None => {
            let (i, o) = estimate_agy_transcript_tokens(transcript);
            tel.input = i;
            tel.output = o;
        }
    }
    // Gemini Flash/Pro karışık tahmini fiyat ($0.15 girdi / $0.60 çıktı per 1M)
    tel.cost = (tel.input as f64 / 1_000_000.0) * 0.15 + (tel.output as f64 / 1_000_000.0) * 0.60;
    let marker_known = turn_marker(transcript, session.updated_ago_secs, agy_turn_running_from).is_some();
    let state = if session.is_working || (hook_working && !marker_known) { "working" } else { "idle" };
    make_view("agy", session, model, tel, state, subagents, now_epoch)
}

fn build_file_view(
    session: &ActiveAgentSession,
    tel: Option<FocusTelemetry>,
    now_epoch: i64,
) -> AgentLiveView {
    let tel = tel.unwrap_or(FocusTelemetry {
        model: String::new(),
        input: 0,
        output: 0,
        cost: 0.0,
        used_percentage: 0.0,
        context_used: 0,
        context_limit: 0,
        recent_tools: Vec::new(),
        ticker: Vec::new(),
        files: HashMap::new(),
        tool_times: Vec::new(),
    });
    let model = if tel.model.is_empty() { session.model.clone() } else { tel.model.clone() };
    let state = if session.is_working { "working" } else { "idle" };
    make_view(&session.agent, session, model, tel, state, Vec::new(), now_epoch)
}

/// Disk üzerindeki tüm ajan oturumları, en yeniden eskiye (cwd'ye göre arama için).
/// Ajan başına varsayılan oturum sayısı; ayarlardan değiştirilebilir (`sessions_per_agent`).
pub(crate) const DEFAULT_SESSIONS_PER_AGENT: usize = 30;

pub(crate) fn recent_sessions() -> Vec<ActiveAgentSession> {
    let limit = DEFAULT_SESSIONS_PER_AGENT;
    let keep = std::collections::HashSet::new();
    let home = dirs::home_dir().unwrap_or_default();
    let agy_dir = home.join(".gemini").join("antigravity-cli");
    let now = std::time::SystemTime::now();
    let mut list = collect_agy_sessions(&agy_dir, now, limit, &keep).0;
    list.extend(collect_claude_sessions(&home, now, limit, &keep));
    list.extend(collect_codex_sessions(&home, now, limit, &keep));
    list.sort_by_key(|s| s.updated_ago_secs);
    list
}

#[tauri::command]
pub fn get_agent_status(session_limit: Option<usize>, pinned_ids: Option<Vec<String>>) -> AgentStatus {
    let keep: std::collections::HashSet<String> = pinned_ids.unwrap_or_default().into_iter().collect();
    let limit = session_limit.unwrap_or(DEFAULT_SESSIONS_PER_AGENT).clamp(5, 500);
    let home = dirs::home_dir().unwrap_or_default();
    let agy_dir = home.join(".gemini").join("antigravity-cli");
    let now = std::time::SystemTime::now();
    let now_epoch = now
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Global dosya: kota + oturum başına dosyası olmayan oturumlar için id eşleşmeli yedek.
    let status = read_agy_status_file(&agy_dir, now);

    // Disk üzerindeki AGY, Claude Code ve Codex oturumlarını tara (en güncel 50 oturum)
    let (mut agy_sessions, _) = collect_agy_sessions(&agy_dir, now, limit, &keep);
    // Her AGY oturumu kendi anlık görüntüsünü kullanır; model listede de gösterilir.
    let mut agy_status: HashMap<String, AgyStatusFile> = HashMap::new();
    for s in agy_sessions.iter_mut() {
        let own = read_agy_conv_status(&agy_dir, &s.full_session_id, now).or_else(|| {
            status
                .as_ref()
                .filter(|g| g.conv_id.as_deref() == Some(s.full_session_id.as_str()))
                .map(clone_agy_status)
        });
        if let Some(st) = own {
            if st.model != "AGY" {
                s.model = st.model.clone();
            }
            agy_status.insert(s.full_session_id.clone(), st);
        }
    }
    let mut session_list = agy_sessions;
    session_list.extend(collect_claude_sessions(&home, now, limit, &keep));
    session_list.extend(collect_codex_sessions(&home, now, limit, &keep));
    session_list.sort_by_key(|s| s.updated_ago_secs);
    session_list.truncate(50);

    // Odak: en yeni oturum. Her ajan türünün en yeni oturumu `flows`a girer; çalışan HER oturum
    // (aynı türden birden fazla olsa da) kendi görünümüyle `agents` listesine girer.
    let focus_id = session_list.first().map(|s| s.full_session_id.clone());
    let mut seen_kinds: Vec<&str> = Vec::new();
    let mut live_views: Vec<AgentLiveView> = Vec::new();
    let mut flow_views: Vec<AgentLiveView> = Vec::new();
    let mut focus_view: Option<AgentLiveView> = None;
    for s in &session_list {
        let newest_of_kind = !seen_kinds.contains(&s.agent.as_str());
        if newest_of_kind {
            seen_kinds.push(s.agent.as_str());
        }
        let is_focus = focus_id.as_deref() == Some(s.full_session_id.as_str());
        if !(newest_of_kind || is_focus || s.is_working) {
            continue;
        }
        let view = match s.agent.as_str() {
            "agy" => {
                let t = agy_dir
                    .join("brain")
                    .join(&s.full_session_id)
                    .join(".system_generated")
                    .join("logs")
                    .join("transcript.jsonl");
                Some(build_agy_view(s, &t, agy_status.get(&s.full_session_id), now_epoch))
            }
            "claude" => Some(build_file_view(
                s,
                find_claude_session_file(&home, &s.full_session_id).and_then(|p| claude_focus_telemetry(&p)),
                now_epoch,
            )),
            "codex" => Some(build_file_view(
                s,
                find_codex_session_file(&home, &s.full_session_id).and_then(|p| codex_focus_telemetry(&p)),
                now_epoch,
            )),
            _ => None,
        };
        if let Some(v) = view {
            if (newest_of_kind || v.state == "working") && !v.recent_tools.is_empty() {
                flow_views.push(v.clone());
            }
            if is_focus {
                focus_view = Some(v.clone());
            }
            if v.state == "working" && live_views.len() < 8 {
                live_views.push(v);
            }
        }
    }

    let top = focus_view.unwrap_or_else(|| AgentLiveView {
        agent: String::new(),
        session_id: String::new(),
        title: String::new(),
        model: status.as_ref().map(|s| s.model.clone()).unwrap_or_else(|| "—".to_string()),
        state: "idle".to_string(),
        used_percentage: 0.0,
        context_used: 0,
        context_limit: 0,
        session_cost: 0.0,
        total_input_tokens: 0,
        total_output_tokens: 0,
        tools_per_minute: 0,
        marquee_text: "YDevDesk hazır.".to_string(),
        ticker_squares: Vec::new(),
        file_heat: Vec::new(),
        subagents: Vec::new(),
        recent_tools: Vec::new(),
    });
    let active_count = session_list.iter().filter(|s| s.is_active).count();

    AgentStatus {
        model: top.model,
        used_percentage: top.used_percentage,
        context_used: top.context_used,
        context_limit: top.context_limit,
        session_cost: top.session_cost,
        total_input_tokens: top.total_input_tokens,
        total_output_tokens: top.total_output_tokens,
        mode: read_caveman_mode(&home),
        agent_state: if live_views.is_empty() { "idle" } else { "working" }.to_string(),
        active_sessions_count: active_count,
        quota_5h_percent: status.as_ref().map(|s| s.quota_5h).unwrap_or(100.0),
        quota_weekly_percent: status.as_ref().map(|s| s.quota_weekly).unwrap_or(100.0),
        tools_per_minute: top.tools_per_minute,
        marquee_text: top.marquee_text,
        ticker_squares: top.ticker_squares,
        file_heat: top.file_heat,
        sessions: session_list,
        subagents: top.subagents,
        recent_tools: top.recent_tools,
        agents: live_views,
        flows: flow_views,
    }
}


#[cfg(test)]
mod focus_tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn claude_aggregate_dedupes_by_message_id_and_reads_incrementally() {
        let dir = std::env::temp_dir().join(format!("ydevdesk-focus-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.jsonl");
        let rec = |id: &str, out: u64| {
            format!(
                r#"{{"type":"assistant","message":{{"id":"{id}","model":"claude-sonnet-5-5","usage":{{"input_tokens":2,"cache_creation_input_tokens":8,"cache_read_input_tokens":100,"output_tokens":{out}}},"content":[]}}}}"#
            )
        };
        let mut f = std::fs::File::create(&path).unwrap();
        // Aynı id iki kez: son usage geçerli olmalı.
        writeln!(f, "{}", rec("m1", 5)).unwrap();
        writeln!(f, "{}", rec("m1", 50)).unwrap();
        f.flush().unwrap();
        let (model, inp, out, cost, ctx) = claude_aggregate(&path).unwrap();
        assert_eq!(model, "claude-sonnet-5-5");
        assert_eq!((inp, out, ctx), (10, 50, 110));
        assert!(cost > 0.0);

        // Yarım satır eklenirse işlenmemeli; tamamlanınca sayılmalı.
        write!(f, "{}", rec("m2", 7).trim_end_matches('}')).unwrap();
        f.flush().unwrap();
        assert_eq!(claude_aggregate(&path).unwrap().2, 50);
        writeln!(f, "}}}}").unwrap();
        f.flush().unwrap();
        assert_eq!(claude_aggregate(&path).unwrap().2, 57);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn claude_tool_detail_maps_known_tools() {
        let v: serde_json::Value = serde_json::json!({"file_path": "/a/b/c.rs"});
        let (d, f) = claude_tool_detail("Edit", Some(&v));
        assert_eq!((d.as_str(), f.as_deref()), ("c.rs", Some("c.rs")));
    }
}

#[cfg(test)]
mod codex_agy_tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn parse_iso_epoch_known_values() {
        assert_eq!(parse_iso_epoch("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_iso_epoch("2026-11-22T19:14:51.893Z"), Some(1_795_374_891));
        assert_eq!(parse_iso_epoch("2024-02-29T12:00:00Z"), Some(1_709_208_000));
        assert_eq!(parse_iso_epoch("bozuk"), None);
    }

    #[test]
    fn patch_files_extracts_names() {
        let p = "*** Begin Patch\n*** Update File: src/a/main.rs\n@@\n*** Add File: b.txt\n*** End Patch";
        assert_eq!(patch_files(p), vec!["main.rs".to_string(), "b.txt".to_string()]);
    }

    #[test]
    fn json_command_string_strips_shell_wrapper() {
        let v = serde_json::json!(["bash", "-lc", "ls -la"]);
        assert_eq!(json_command_string(&v).as_deref(), Some("ls -la"));
    }

    #[test]
    fn codex_telemetry_reads_tokens_model_and_tools() {
        let dir = std::env::temp_dir().join(format!("ydevdesk-codex-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rollout-x.jsonl");
        let mut f = std::fs::File::create(&path).unwrap();
        let lines = [
            r#"{"timestamp":"2026-11-22T19:00:00Z","type":"turn_context","payload":{"model":"gpt-5.4"}}"#,
            r#"{"timestamp":"2026-11-22T19:00:01Z","type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"command\":[\"bash\",\"-lc\",\"cargo test\"]}"}}"#,
            r#"{"timestamp":"2026-11-22T19:00:02Z","type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","input":"*** Begin Patch\n*** Update File: src/lib.rs\n*** End Patch"}}"#,
            r#"{"timestamp":"2026-11-22T19:00:03Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":50},"last_token_usage":{"input_tokens":50000},"model_context_window":200000}}}"#,
        ];
        for l in lines {
            writeln!(f, "{l}").unwrap();
        }
        f.flush().unwrap();
        let t = codex_focus_telemetry(&path).unwrap();
        assert_eq!(t.model, "gpt-5.4");
        assert_eq!((t.input, t.output), (600, 50));
        assert!((t.used_percentage - 25.0).abs() < 1e-9);
        assert_eq!(t.recent_tools.len(), 2);
        assert_eq!(t.recent_tools[0].detail, "lib.rs"); // en yeni önce
        assert_eq!(t.recent_tools[1].detail, "cargo test");
        assert_eq!(t.files.get("lib.rs"), Some(&1));
        assert_eq!(t.tool_times.len(), 2);
        assert!(t.cost > 0.0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod window_tests {
    use super::claude_context_window as w;

    #[test]
    fn context_window_by_model() {
        assert_eq!(w("claude-sonnet-5-5"), 1_000_000);
        assert_eq!(w("claude-opus-5-5"), 1_000_000);
        assert_eq!(w("claude-haiku-5-5"), 1_000_000);
        assert_eq!(w("claude-fable-5-2"), 1_000_000);
        assert_eq!(w("claude-opus-4-8"), 1_000_000);
        assert_eq!(w("claude-haiku-4-5"), 200_000);
        assert_eq!(w("claude-sonnet-4-5"), 200_000);
        assert_eq!(w("claude-sonnet-4-5[1m]"), 1_000_000);
    }
}


#[cfg(test)]
mod turn_marker_tests {
    use super::*;

    #[test]
    fn claude_turn_states() {
        let tool = r#"{"type":"assistant","message":{"stop_reason":"tool_use","content":[]}}"#;
        let result = r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"x"}]}}"#;
        let noise = r#"{"type":"api-request","x":1}"#;
        let end = r#"{"type":"assistant","message":{"stop_reason":"end_turn","content":[]}}"#;
        let dur = r#"{"type":"system","subtype":"turn_duration"}"#;
        let slash = r#"{"type":"user","message":{"content":"<command-name>/model</command-name>"}}"#;
        let intr = r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]}}"#;
        let j = |rows: &[&str]| rows.join("\n");
        assert_eq!(claude_turn_running_from(&j(&[end, tool, noise])), Some(true)); // araç çalışıyor
        assert_eq!(claude_turn_running_from(&j(&[tool, result, noise])), Some(true)); // sonuç döndü, sürüyor
        assert_eq!(claude_turn_running_from(&j(&[tool, end, noise])), Some(false));
        assert_eq!(claude_turn_running_from(&j(&[tool, end, dur])), Some(false));
        assert_eq!(claude_turn_running_from(&j(&[end, slash])), Some(false)); // slash komutu tur başlatmaz
        assert_eq!(claude_turn_running_from(&j(&[tool, intr])), Some(false));
        assert_eq!(claude_turn_running_from(""), None);
    }

    #[test]
    fn agy_and_codex_turn_states() {
        let call = r#"{"type":"PLANNER_RESPONSE","status":"DONE","tool_calls":[{"name":"run_command"}]}"#;
        let fin = r#"{"type":"PLANNER_RESPONSE","status":"DONE","content":"bitti"}"#;
        let res = r#"{"type":"GENERIC","status":"DONE"}"#;
        let sys = r#"{"type":"SYSTEM_MESSAGE"}"#;
        assert_eq!(agy_turn_running_from(&[call, res].join("\n")), Some(true));
        assert_eq!(agy_turn_running_from(&[call, res, fin, sys].join("\n")), Some(false));
        let start = r#"{"type":"event_msg","payload":{"type":"task_started"}}"#;
        let tok = r#"{"type":"event_msg","payload":{"type":"token_count"}}"#;
        let done = r#"{"type":"event_msg","payload":{"type":"task_complete"}}"#;
        assert_eq!(codex_turn_running_from(&[start, tok].join("\n")), Some(true));
        assert_eq!(codex_turn_running_from(&[start, tok, done, tok].join("\n")), Some(false));
        assert_eq!(codex_turn_running_from(tok), None);
    }

    #[test]
    fn working_resolution() {
        assert!(resolve_working(100, Some(true))); // uzun araç: dosya yazılmasa da çalışıyor
        assert!(!resolve_working(3, Some(false))); // tur bitti: hemen boşta
        assert!(!resolve_working(TURN_STALE_SECS + 1, Some(true))); // takılı kalma sınırı
        assert!(resolve_working(5, None)); // işaret yok: eski mtime davranışı
        assert!(!resolve_working(60, None));
    }
}

#[cfg(test)]
mod cost_anchor_tests {
    use super::*;

    #[test]
    fn cost_is_anchored_to_cost_state_and_scales_later_messages() {
        let dir = std::env::temp_dir().join(format!("ydd_anchor_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.jsonl");
        let msg = |id: &str| {
            format!(r#"{{"type":"assistant","message":{{"id":"{id}","model":"claude-sonnet-5-5","usage":{{"input_tokens":1000,"output_tokens":100}}}}}}"#)
        };
        // m1 = 0.003$ yerel; Claude Code 0.00315$ diyor (çarpan 1.05); m2 çapadan sonra gelir.
        let rows = [msg("m1"), r#"{"type":"cost-state","totalCostUSD":0.00315}"#.to_string(), msg("m2")];
        std::fs::write(&path, rows.join("\n") + "\n").unwrap();
        let (_, _, _, cost, _) = claude_aggregate(&path).unwrap();
        assert!((cost - 0.00630).abs() < 1e-9, "cost = {cost}");
        // cost-state yoksa yerel hesap kullanılır.
        let path2 = dir.join("t.jsonl");
        std::fs::write(&path2, [msg("a"), msg("b")].join("\n") + "\n").unwrap();
        let (_, _, _, cost2, _) = claude_aggregate(&path2).unwrap();
        assert!((cost2 - 0.006).abs() < 1e-9, "cost2 = {cost2}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod agy_per_conv_tests {
    use super::*;

    #[test]
    fn each_conversation_reads_its_own_snapshot() {
        let dir = std::env::temp_dir().join(format!("ydd_conv_{}", std::process::id()));
        let snap = dir.join("cache").join("statusline");
        std::fs::create_dir_all(&snap).unwrap();
        let a = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
        let b = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
        let w = |id: &str, inp: u64| {
            let j = format!(
                r#"{{"conversation_id":"{id}","model":{{"display_name":"Gemini 4 Neon"}},"context_window":{{"total_input_tokens":{inp},"total_output_tokens":1,"context_window_size":1000,"used_percentage":10.0}}}}"#
            );
            std::fs::write(snap.join(format!("{id}.json")), j).unwrap();
        };
        w(a, 111);
        w(b, 222);
        let now = std::time::SystemTime::now();
        assert_eq!(read_agy_conv_status(&dir, a, now).unwrap().input, 111);
        assert_eq!(read_agy_conv_status(&dir, b, now).unwrap().input, 222);
        assert!(read_agy_conv_status(&dir, "../etc/passwd", now).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod pending_tests {
    use super::*;

    #[test]
    fn stale_tool_use_is_pending_but_not_working() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("s.jsonl");
        std::fs::write(
            &f,
            "{\"type\":\"user\",\"message\":{\"content\":\"yap\"}}\n{\"type\":\"assistant\",\"message\":{\"stop_reason\":\"tool_use\"}}\n",
        )
        .unwrap();
        // Arayüz semantiği: 900 sn'den eski işaret yok sayılır.
        assert_eq!(turn_marker(&f, 5000, claude_turn_running_from), None);
        assert!(!resolve_working(5000, turn_marker(&f, 5000, claude_turn_running_from)));
        // Devir güvenliği: yaştan bağımsız Some(true).
        assert_eq!(turn_marker_uncapped(&f, 5000, claude_turn_running_from), Some(true));
        assert_eq!(turn_marker_uncapped(&f, PENDING_MAX_AGE_SECS + 1, claude_turn_running_from), None);
    }
}
