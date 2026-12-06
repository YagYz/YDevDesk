//! Deklaratif eklenti yükleyici: `<config>/extensions/<id>/extension.json`.
//! Eklentiler yalnızca veridir; kod çalıştırılmaz.

use crate::plugins::{is_safe_id, open_dir_in_file_manager};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MANIFEST: &str = "extension.json";

#[derive(Serialize, Debug, Clone)]
pub struct ExtensionInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub min_app_version: Option<String>,
    /// Ham JSON: bilinmeyen alanlar korunur, ayrıştırma frontend'de.
    pub contributes: serde_json::Value,
    pub error: Option<String>,
}

fn extensions_root_dir() -> PathBuf {
    crate::ydevdesk_config_dir().join("extensions")
}

fn error_info(id: &str, error: String) -> ExtensionInfo {
    ExtensionInfo {
        id: id.to_string(),
        name: id.to_string(),
        version: String::new(),
        description: String::new(),
        author: String::new(),
        min_app_version: None,
        contributes: serde_json::json!({}),
        error: Some(error),
    }
}

fn str_field(v: &serde_json::Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn load_one(dir: &Path, dir_name: &str) -> ExtensionInfo {
    if !is_safe_id(dir_name) {
        return error_info(dir_name, "Klasör adı geçersiz (yalnızca harf, rakam, - ve _).".to_string());
    }
    let text = match std::fs::read_to_string(dir.join(MANIFEST)) {
        Ok(t) => t,
        Err(e) => return error_info(dir_name, format!("{} okunamadı: {}", MANIFEST, e)),
    };
    let v: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => return error_info(dir_name, format!("{} ayrıştırılamadı: {}", MANIFEST, e)),
    };
    if !v.is_object() {
        return error_info(dir_name, format!("{} bir JSON nesnesi olmalı.", MANIFEST));
    }
    let id = str_field(&v, "id");
    if !id.is_empty() && id != dir_name {
        return error_info(dir_name, format!("'id' ({}) klasör adıyla uyuşmuyor.", id));
    }
    let name = str_field(&v, "name");
    if name.is_empty() {
        return error_info(dir_name, "'name' alanı eksik.".to_string());
    }
    let contributes = match v.get("contributes") {
        None | Some(serde_json::Value::Null) => serde_json::json!({}),
        Some(c) if c.is_object() => c.clone(),
        Some(_) => return error_info(dir_name, "'contributes' bir nesne olmalı.".to_string()),
    };
    let version = str_field(&v, "version");
    ExtensionInfo {
        id: dir_name.to_string(),
        name,
        version: if version.is_empty() { "1.0.0".to_string() } else { version },
        description: str_field(&v, "description"),
        author: str_field(&v, "author"),
        min_app_version: v
            .get("minAppVersion")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
        contributes,
        error: None,
    }
}

fn list_in(root: &Path) -> Vec<ExtensionInfo> {
    let entries = match std::fs::read_dir(root) {
        Ok(e) => e,
        Err(_) => return Vec::new(),
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(dir_name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        out.push(load_one(&path, dir_name));
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

fn read_file_in(root: &Path, id: &str, rel: &str) -> Result<String, String> {
    if !is_safe_id(id) {
        return Err("Geçersiz eklenti kimliği.".to_string());
    }
    let canon_dir = std::fs::canonicalize(root.join(id))
        .map_err(|e| format!("Eklenti klasörü bulunamadı: {}", e))?;
    if rel.starts_with('/') || rel.starts_with('\\') || Path::new(rel).is_absolute() {
        return Err("Mutlak yol kullanılamaz.".to_string());
    }
    let mut target = canon_dir.clone();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(p) => target.push(p),
            Component::CurDir => {}
            _ => return Err("Geçersiz yol: '..' veya mutlak yol kullanılamaz.".to_string()),
        }
    }
    let canon = std::fs::canonicalize(&target)
        .map_err(|e| format!("Eklenti dosyası bulunamadı: {}", e))?;
    if !canon.starts_with(&canon_dir) || !canon.is_file() {
        return Err("Eklenti dosyası izin verilmeyen bir yolda.".to_string());
    }
    let meta = std::fs::metadata(&canon).map_err(|e| format!("Dosya bilgisi alınamadı: {}", e))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("Eklenti dosyası 2 MB sınırını aşıyor.".to_string());
    }
    std::fs::read_to_string(&canon).map_err(|e| format!("Eklenti dosyası okunamadı: {}", e))
}

fn remove_in(root: &Path, id: &str) -> Result<(), String> {
    if !is_safe_id(id) {
        return Err("Geçersiz eklenti kimliği.".to_string());
    }
    let canon_root = std::fs::canonicalize(root)
        .map_err(|e| format!("Eklenti dizini bulunamadı: {}", e))?;
    let target = std::fs::canonicalize(root.join(id))
        .map_err(|e| format!("Eklenti bulunamadı: {}", e))?;
    if !target.starts_with(&canon_root) || target == canon_root {
        return Err("İzin verilmeyen eklenti yolu.".to_string());
    }
    std::fs::remove_dir_all(&target).map_err(|e| format!("Eklenti kaldırılamadı: {}", e))
}

fn sample_in(root: &Path) -> Result<String, String> {
    std::fs::create_dir_all(root).map_err(|e| format!("Eklenti klasörü oluşturulamadı: {}", e))?;
    // create_dir atomiktir: var olan örneğin üzerine yazmaz, sıradaki boş adı alır.
    let mut id = "hello-ext".to_string();
    let mut n = 1;
    let dir = loop {
        let candidate = root.join(&id);
        match std::fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                n += 1;
                id = format!("hello-ext-{}", n);
            }
            Err(e) => return Err(format!("Eklenti klasörü oluşturulamadı: {}", e)),
        }
    };
    let manifest = serde_json::json!({
        "id": id,
        "name": "Hello Extension",
        "version": "1.0.0",
        "description": "Örnek eklenti: küçük bir dil (.hello) ve bir tema.",
        "author": "YDevDesk",
        "minAppVersion": "1.6.0",
        "contributes": {
            "languages": [
                { "id": "hello", "aliases": ["Hello"], "extensions": [".hello"], "filenames": [] }
            ],
            "themes": [
                { "label": "Hello Gece", "uiTheme": "vs-dark", "path": "./hello-gece.json" }
            ]
        }
    });
    let write = |name: &str, content: String| {
        std::fs::write(dir.join(name), content).map_err(|e| format!("{} yazılamadı: {}", name, e))
    };
    write(
        MANIFEST,
        serde_json::to_string_pretty(&manifest).map_err(|e| format!("JSON hatası: {}", e))?,
    )?;
    let theme = serde_json::json!({
        "name": "Hello Gece",
        "type": "dark",
        "colors": {
            "editor.background": "#0b1020",
            "editor.foreground": "#e6edf7"
        },
        "tokenColors": [
            { "scope": ["comment"], "settings": { "foreground": "#6b7a90", "fontStyle": "italic" } },
            { "scope": ["string"], "settings": { "foreground": "#9ece6a" } },
            { "scope": ["keyword"], "settings": { "foreground": "#bb9af7" } }
        ]
    });
    write(
        "hello-gece.json",
        serde_json::to_string_pretty(&theme).map_err(|e| format!("JSON hatası: {}", e))?,
    )?;
    Ok(id)
}

#[tauri::command]
pub fn list_extensions() -> Vec<ExtensionInfo> {
    list_in(&extensions_root_dir())
}

#[tauri::command]
pub fn read_extension_file(id: String, rel: String) -> Result<String, String> {
    read_file_in(&extensions_root_dir(), &id, &rel)
}

#[tauri::command]
pub fn remove_extension(id: String) -> Result<(), String> {
    remove_in(&extensions_root_dir(), &id)
}

#[tauri::command]
pub fn open_extensions_dir() -> Result<String, String> {
    open_dir_in_file_manager(&extensions_root_dir())
}

#[tauri::command]
pub fn create_sample_extension() -> Result<String, String> {
    sample_in(&extensions_root_dir())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn ext(root: &Path, id: &str, manifest: &str) {
        let d = root.join(id);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join(MANIFEST), manifest).unwrap();
    }

    #[test]
    fn lists_valid_and_isolates_broken() {
        let d = tempfile::tempdir().unwrap();
        ext(d.path(), "good", r#"{"id":"good","name":"Good","minAppVersion":"1.6.0","contributes":{"languages":[{"id":"x"}],"languageServer":{"command":"a"}}}"#);
        ext(d.path(), "broken", "{ not json");
        ext(d.path(), "mismatch", r#"{"id":"other","name":"M"}"#);
        ext(d.path(), "noname", r#"{"id":"noname"}"#);
        fs::create_dir_all(d.path().join("empty")).unwrap();
        fs::create_dir_all(d.path().join("bad id")).unwrap();
        let list = list_in(d.path());
        assert_eq!(list.len(), 6);
        let by = |id: &str| list.iter().find(|e| e.id == id).unwrap();
        let g = by("good");
        assert!(g.error.is_none());
        assert_eq!(g.name, "Good");
        assert_eq!(g.version, "1.0.0");
        assert_eq!(g.min_app_version.as_deref(), Some("1.6.0"));
        assert!(g.contributes.get("languageServer").is_some());
        for id in ["broken", "mismatch", "noname", "empty", "bad id"] {
            assert!(by(id).error.is_some(), "{}", id);
        }
    }

    #[test]
    fn list_missing_root_is_empty() {
        let d = tempfile::tempdir().unwrap();
        assert!(list_in(&d.path().join("yok")).is_empty());
    }

    #[test]
    fn read_file_confined() {
        let d = tempfile::tempdir().unwrap();
        ext(d.path(), "e", r#"{"name":"E"}"#);
        fs::write(d.path().join("e/a.json"), "{}").unwrap();
        fs::write(d.path().join("secret.txt"), "gizli").unwrap();
        assert_eq!(read_file_in(d.path(), "e", "a.json").unwrap(), "{}");
        assert_eq!(read_file_in(d.path(), "e", "./a.json").unwrap(), "{}");
        assert!(read_file_in(d.path(), "e", "../secret.txt").is_err());
        assert!(read_file_in(d.path(), "e", "../e/a.json").is_err());
        let abs = d.path().join("secret.txt");
        assert!(read_file_in(d.path(), "e", abs.to_str().unwrap()).is_err());
        assert!(read_file_in(d.path(), "../e", "a.json").is_err());
        assert!(read_file_in(d.path(), "e", "yok.json").is_err());
        assert!(read_file_in(d.path(), "e", "").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn read_file_rejects_symlink_escape() {
        let d = tempfile::tempdir().unwrap();
        ext(d.path(), "e", r#"{"name":"E"}"#);
        fs::write(d.path().join("secret.txt"), "gizli").unwrap();
        std::os::unix::fs::symlink(d.path().join("secret.txt"), d.path().join("e/link.txt")).unwrap();
        std::os::unix::fs::symlink(d.path(), d.path().join("e/dirlink")).unwrap();
        assert!(read_file_in(d.path(), "e", "link.txt").is_err());
        assert!(read_file_in(d.path(), "e", "dirlink/secret.txt").is_err());
    }

    #[test]
    fn read_file_size_limit() {
        let d = tempfile::tempdir().unwrap();
        ext(d.path(), "e", r#"{"name":"E"}"#);
        fs::write(d.path().join("e/big.txt"), vec![b'a'; 2 * 1024 * 1024 + 1]).unwrap();
        fs::write(d.path().join("e/ok.txt"), vec![b'a'; 2 * 1024 * 1024]).unwrap();
        assert!(read_file_in(d.path(), "e", "big.txt").is_err());
        assert!(read_file_in(d.path(), "e", "ok.txt").is_ok());
    }

    #[test]
    fn remove_extension_works_and_guards() {
        let d = tempfile::tempdir().unwrap();
        ext(d.path(), "e", r#"{"name":"E"}"#);
        remove_in(d.path(), "e").unwrap();
        assert!(!d.path().join("e").exists());
        assert!(remove_in(d.path(), "e").is_err());
        assert!(remove_in(d.path(), "..").is_err());
        assert!(remove_in(d.path(), "a/b").is_err());
        assert!(d.path().exists());
    }

    #[test]
    fn sample_twice_does_not_overwrite() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let a = sample_in(&root).unwrap();
        fs::write(root.join(&a).join("marker.txt"), "x").unwrap();
        let b = sample_in(&root).unwrap();
        assert_ne!(a, b);
        assert!(root.join(&a).join("marker.txt").is_file());
        let list = list_in(&root);
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|e| e.error.is_none()));
        assert!(read_file_in(&root, &b, "hello-gece.json").is_ok());
    }
}
