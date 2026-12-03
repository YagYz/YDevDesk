//! Kullanıcı tanımlı komut paleti girdileri: `~/.config/ydevdesk/commands/*.json`.
//! Tema ve eklenti sistemi gibi dosya bırakarak genişletilir; her dosya tek bir komut
//! nesnesi ya da komut dizisi içerebilir. Komutlar yalnızca kullanıcının kendi
//! yapılandırma klasöründen okunur ve palette çalıştırılmadan önce görünür kalır.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

use crate::plugins::{is_safe_id, open_dir_in_file_manager};

const MAX_FILE_BYTES: u64 = 64 * 1024;
const MAX_COMMANDS: usize = 200;
const MAX_COMMAND_LEN: usize = 2000;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct UserCommand {
    /// Dosya içinde benzersiz kimlik; yoksa `<dosya>-<sıra>` üretilir.
    #[serde(default)]
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    /// Palette gruplama etiketi (varsayılan: "Özel").
    #[serde(default)]
    pub group: String,
    /// Terminale yazılacak komut.
    pub command: String,
    /// `true` ise etkin terminal yerine yeni bir terminal sekmesinde açılır.
    #[serde(default)]
    pub new_terminal: bool,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum OneOrMany {
    Many(Vec<UserCommand>),
    One(UserCommand),
}

fn commands_root_dir() -> PathBuf {
    crate::ydevdesk_config_dir().join("commands")
}

fn parse_file(stem: &str, content: &str) -> Vec<UserCommand> {
    let parsed = match serde_json::from_str::<OneOrMany>(content) {
        Ok(OneOrMany::Many(v)) => v,
        Ok(OneOrMany::One(c)) => vec![c],
        Err(_) => return Vec::new(),
    };
    parsed
        .into_iter()
        .enumerate()
        .filter_map(|(i, mut c)| {
            c.title = c.title.trim().to_string();
            c.command = c.command.trim().to_string();
            if c.title.is_empty() || c.command.is_empty() || c.command.len() > MAX_COMMAND_LEN {
                return None;
            }
            if c.id.is_empty() {
                c.id = format!("{}-{}", stem, i + 1);
            }
            if !is_safe_id(&c.id) {
                return None;
            }
            c.id = format!("{}:{}", stem, c.id);
            if c.group.trim().is_empty() {
                c.group = "Özel".to_string();
            }
            Some(c)
        })
        .collect()
}

#[tauri::command]
pub fn list_user_commands() -> Vec<UserCommand> {
    let mut out: Vec<UserCommand> = Vec::new();
    let Ok(entries) = std::fs::read_dir(commands_root_dir()) else {
        return out;
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    files.sort();
    for path in files {
        let stem = match path.file_stem().and_then(|s| s.to_str()) {
            Some(s) if is_safe_id(s) => s.to_string(),
            _ => continue,
        };
        match std::fs::metadata(&path) {
            Ok(m) if m.len() <= MAX_FILE_BYTES => {}
            _ => continue,
        }
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        out.extend(parse_file(&stem, &content));
        if out.len() >= MAX_COMMANDS {
            out.truncate(MAX_COMMANDS);
            break;
        }
    }
    out
}

#[tauri::command]
pub fn open_user_commands_dir() -> Result<String, String> {
    let dir = commands_root_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Komut klasörü oluşturulamadı: {}", e))?;
    open_dir_in_file_manager(&dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_object_and_array() {
        let one = parse_file("deploy", r#"{"title":"Deploy","command":"make deploy"}"#);
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].id, "deploy:deploy-1");
        assert_eq!(one[0].group, "Özel");
        assert!(!one[0].new_terminal);

        let many = parse_file(
            "git",
            r#"[{"id":"st","title":"Status","command":"git status","new_terminal":true},{"title":"Log","command":"git log"}]"#,
        );
        assert_eq!(many.len(), 2);
        assert_eq!(many[0].id, "git:st");
        assert!(many[0].new_terminal);
        assert_eq!(many[1].id, "git:git-2");
    }

    #[test]
    fn skips_invalid_entries() {
        assert!(parse_file("x", "not json").is_empty());
        assert!(parse_file("x", r#"{"title":"","command":"ls"}"#).is_empty());
        assert!(parse_file("x", r#"{"title":"T","command":"  "}"#).is_empty());
        assert!(parse_file("x", r#"{"id":"../a","title":"T","command":"ls"}"#).is_empty());
        let long = format!(r#"{{"title":"T","command":"{}"}}"#, "a".repeat(MAX_COMMAND_LEN + 1));
        assert!(parse_file("x", &long).is_empty());
    }
}
