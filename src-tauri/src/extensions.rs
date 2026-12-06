//! Deklaratif eklenti yükleyici: `<config>/extensions/<id>/extension.json`.
//! Eklentiler yalnızca veridir; kod çalıştırılmaz.

use crate::plugins::{is_safe_id, open_dir_in_file_manager};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};

const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MANIFEST: &str = "extension.json";

/// Kütüphane yalnızca bu sabit tabandan indirir (kullanıcı adres veremez).
const LIBRARY_BASE: &str = "https://ydevdesk.yagizpesker.com/extensions/";
const LIBRARY_HOST: &str = "ydevdesk.yagizpesker.com";
const MAX_INDEX_BYTES: usize = 512 * 1024;
const MAX_BUNDLE_BYTES: usize = 2 * 1024 * 1024;
const MAX_BUNDLE_FILE_BYTES: usize = 1024 * 1024;
const INDEX_CACHE: &str = "extensions-index-cache.json";
/// Kurulum sırasında kök içinde geçici klasörler bu önekle açılır; listelemede gizlenir.
const TMP_PREFIX: &str = ".tmp-";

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
        if dir_name.starts_with(TMP_PREFIX) {
            continue;
        }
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

// ---------------------------------------------------------------------------------------------
// Kütüphane (siteden indirilen eklentiler)
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct LibraryEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    pub version: String,
    #[serde(default, alias = "minAppVersion")]
    pub min_app_version: Option<String>,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub languages: Vec<String>,
    #[serde(default)]
    pub requires: Vec<String>,
}

/// Paket dosya adı: `[A-Za-z0-9._-]+\.json`, nokta ile başlamaz, `..` içermez.
fn is_safe_bundle_name(name: &str) -> bool {
    name.len() > ".json".len()
        && name.ends_with(".json")
        && !name.starts_with('.')
        && !name.contains("..")
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Paket içi dosya yolu: göreli, `..`/mutlak/sürücü harfi/ters bölü yok, `extension.json` ayrılmış.
pub(crate) fn is_safe_rel(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\\') || rel.contains(':') || rel.contains('\0') || rel.contains("//") || rel.ends_with('/') {
        return false;
    }
    if rel.starts_with('/') || Path::new(rel).is_absolute() {
        return false;
    }
    let mut count = 0;
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(_) => count += 1,
            _ => return false,
        }
    }
    count > 0 && rel != MANIFEST
}

fn is_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// `{ "version": 1, "extensions": [...] }`. Bozuk girdiler atlanır; yapı bozuksa hata.
pub(crate) fn parse_index(body: &str) -> Result<Vec<LibraryEntry>, String> {
    let v: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("Kütüphane indeksi ayrıştırılamadı: {e}"))?;
    if v.get("version").and_then(|x| x.as_u64()) != Some(1) {
        return Err("Kütüphane indeksi desteklenmeyen sürümde.".to_string());
    }
    let list = v
        .get("extensions")
        .and_then(|x| x.as_array())
        .ok_or_else(|| "Kütüphane indeksinde 'extensions' dizisi yok.".to_string())?;
    let mut out = Vec::new();
    for item in list {
        let Ok(e) = serde_json::from_value::<LibraryEntry>(item.clone()) else { continue };
        if is_safe_id(&e.id) && is_safe_bundle_name(&e.url) && is_hex64(&e.sha256) && !e.version.is_empty() {
            out.push(e);
        }
    }
    Ok(out)
}

pub(crate) fn verify_sha256(bytes: &[u8], expected: &str) -> bool {
    let expected = expected.trim();
    if !is_hex64(expected) {
        return false;
    }
    let digest = Sha256::digest(bytes);
    let actual: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    actual.eq_ignore_ascii_case(expected)
}

fn write_tree(dir: &Path, manifest: &serde_json::Value, files: &[(&String, &str)]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Geçici klasör oluşturulamadı: {e}"))?;
    let text = serde_json::to_string_pretty(manifest).map_err(|e| format!("JSON hatası: {e}"))?;
    std::fs::write(dir.join(MANIFEST), text).map_err(|e| format!("{MANIFEST} yazılamadı: {e}"))?;
    for (rel, content) in files {
        let target = dir.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("'{rel}' klasörü oluşturulamadı: {e}"))?;
        }
        std::fs::write(&target, content).map_err(|e| format!("'{rel}' yazılamadı: {e}"))?;
    }
    Ok(())
}

/// Paketi (`{ manifest, files }`) doğrular ve `root/<id>/` içine kurar. Önce hepsi doğrulanır,
/// sonra geçici klasöre yazılır, yalnızca tamamı başarılıysa yerine taşınır (yarım kurulum kalmaz).
pub(crate) fn write_bundle(root: &Path, id: &str, bundle: &str) -> Result<(), String> {
    if !is_safe_id(id) {
        return Err("Geçersiz eklenti kimliği.".to_string());
    }
    if bundle.len() > MAX_BUNDLE_BYTES {
        return Err("Eklenti paketi 2 MB sınırını aşıyor.".to_string());
    }
    let v: serde_json::Value =
        serde_json::from_str(bundle).map_err(|e| format!("Eklenti paketi ayrıştırılamadı: {e}"))?;
    let manifest = v
        .get("manifest")
        .filter(|m| m.is_object())
        .ok_or_else(|| "Eklenti paketinde 'manifest' nesnesi yok.".to_string())?;
    let manifest_id = manifest.get("id").and_then(|x| x.as_str()).unwrap_or("");
    if manifest_id != id {
        return Err(format!("Paket kimliği ('{manifest_id}') istenen eklentiyle ('{id}') uyuşmuyor."));
    }
    let files_obj = match v.get("files") {
        None | Some(serde_json::Value::Null) => None,
        Some(f) => Some(f.as_object().ok_or_else(|| "'files' bir nesne olmalı.".to_string())?),
    };
    let mut files: Vec<(&String, &str)> = Vec::new();
    if let Some(map) = files_obj {
        for (rel, content) in map {
            if !is_safe_rel(rel) {
                return Err(format!("Pakette güvensiz dosya yolu: '{rel}'."));
            }
            let text = content
                .as_str()
                .ok_or_else(|| format!("'{rel}' içeriği metin olmalı."))?;
            if text.len() > MAX_BUNDLE_FILE_BYTES {
                return Err(format!("'{rel}' dosyası 1 MB sınırını aşıyor."));
            }
            files.push((rel, text));
        }
    }

    std::fs::create_dir_all(root).map_err(|e| format!("Eklenti klasörü oluşturulamadı: {e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = root.join(format!("{TMP_PREFIX}{id}-{}-{stamp}", std::process::id()));
    let result = (|| {
        write_tree(&tmp, manifest, &files)?;
        // Yerine koymadan önce kurulan paket yükleyiciden geçmeli.
        let info = load_one(&tmp, id);
        if let Some(err) = info.error {
            return Err(format!("Eklenti manifesti geçersiz: {err}"));
        }
        let dest = root.join(id);
        if dest.exists() {
            let backup = root.join(format!("{TMP_PREFIX}old-{id}-{}-{stamp}", std::process::id()));
            std::fs::rename(&dest, &backup).map_err(|e| format!("Eski kurulum yedeklenemedi: {e}"))?;
            if let Err(e) = std::fs::rename(&tmp, &dest) {
                let _ = std::fs::rename(&backup, &dest);
                return Err(format!("Eklenti yerine taşınamadı: {e}"));
            }
            let _ = std::fs::remove_dir_all(&backup);
        } else {
            std::fs::rename(&tmp, &dest).map_err(|e| format!("Eklenti yerine taşınamadı: {e}"))?;
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

/// Ağ başarılıysa indeksi ayrıştırıp önbelleğe yazar; ağ hatasında önbellek varsa onu döner.
fn index_with_cache(
    fetch: impl FnOnce() -> Result<String, String>,
    cache: &Path,
) -> Result<Vec<LibraryEntry>, String> {
    match fetch() {
        Ok(body) => {
            let list = parse_index(&body)?;
            if let Some(dir) = cache.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(cache, &body);
            Ok(list)
        }
        Err(net_err) => match std::fs::read_to_string(cache).ok().and_then(|t| parse_index(&t).ok()) {
            Some(list) => Ok(list),
            None => Err(format!(
                "Kütüphaneye ulaşılamadı ve yerel önbellek yok: {net_err}"
            )),
        },
    }
}

/// Dosyayı sabit tabandan indirir; en fazla `limit` bayt. Yönlendirmeler yalnızca aynı ana makineye.
fn http_get(name: &str, limit: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(concat!("YDevDesk/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let ok = attempt.previous().len() < 3
                && attempt.url().scheme() == "https"
                && attempt.url().host_str() == Some(LIBRARY_HOST);
            if ok { attempt.follow() } else { attempt.stop() }
        }))
        .build()
        .map_err(|e| format!("HTTP istemcisi oluşturulamadı: {e}"))?;
    let url = format!("{LIBRARY_BASE}{name}");
    let resp = client
        .get(&url)
        .send()
        .map_err(|e| format!("'{name}' indirilemedi: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("'{name}' indirilemedi: HTTP {}", resp.status().as_u16()));
    }
    if resp.content_length().is_some_and(|n| n as usize > limit) {
        return Err(format!("'{name}' {} KB sınırını aşıyor.", limit / 1024));
    }
    let mut buf = Vec::new();
    resp.take(limit as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("'{name}' okunamadı: {e}"))?;
    if buf.len() > limit {
        return Err(format!("'{name}' {} KB sınırını aşıyor.", limit / 1024));
    }
    Ok(buf)
}

/// Kurulum akışı; `fetch(dosya, sınır)` enjekte edilir (testte ağ yok).
fn install_with(
    root: &Path,
    id: &str,
    version: &str,
    fetch: &dyn Fn(&str, usize) -> Result<Vec<u8>, String>,
) -> Result<ExtensionInfo, String> {
    if !is_safe_id(id) {
        return Err("Geçersiz eklenti kimliği.".to_string());
    }
    let index_bytes = fetch("index.json", MAX_INDEX_BYTES)?;
    let index_text = String::from_utf8(index_bytes).map_err(|_| "İndeks geçerli UTF-8 değil.".to_string())?;
    let entry = parse_index(&index_text)?
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| format!("'{id}' kütüphanede bulunamadı."))?;
    if entry.version != version {
        return Err(format!(
            "İstenen sürüm ({version}) kütüphanedeki sürümle ({}) uyuşmuyor; listeyi yenileyin.",
            entry.version
        ));
    }
    let bundle_bytes = fetch(&entry.url, MAX_BUNDLE_BYTES)?;
    if bundle_bytes.len() > MAX_BUNDLE_BYTES {
        return Err("Eklenti paketi 2 MB sınırını aşıyor.".to_string());
    }
    if !verify_sha256(&bundle_bytes, &entry.sha256) {
        return Err("Paket sha256 doğrulaması başarısız; kurulum iptal edildi.".to_string());
    }
    let bundle = String::from_utf8(bundle_bytes).map_err(|_| "Paket geçerli UTF-8 değil.".to_string())?;
    write_bundle(root, id, &bundle)?;
    Ok(load_one(&root.join(id), id))
}

#[tauri::command]
pub async fn fetch_extension_index() -> Result<Vec<LibraryEntry>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let cache = crate::ydevdesk_config_dir().join(INDEX_CACHE);
        index_with_cache(
            || {
                let bytes = http_get("index.json", MAX_INDEX_BYTES)?;
                String::from_utf8(bytes).map_err(|_| "İndeks geçerli UTF-8 değil.".to_string())
            },
            &cache,
        )
    })
    .await
    .map_err(|e| format!("İndeks alınamadı: {e}"))?
}

#[tauri::command]
pub async fn install_library_extension(id: String, version: String) -> Result<ExtensionInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        install_with(&extensions_root_dir(), &id, &version, &http_get)
    })
    .await
    .map_err(|e| format!("Kurulum başarısız: {e}"))?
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


    // ---- kütüphane ----

    fn hex_sha(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
    }

    fn bundle_json(id: &str, files: serde_json::Value) -> String {
        serde_json::json!({
            "manifest": { "id": id, "name": "Lib", "version": "1.0.0", "contributes": {} },
            "files": files
        })
        .to_string()
    }

    fn index_json(id: &str, version: &str, url: &str, sha: &str) -> String {
        serde_json::json!({
            "version": 1,
            "extensions": [{
                "id": id, "name": "Lib", "description": "d", "author": "a", "version": version,
                "minAppVersion": "1.6.0", "url": url, "sha256": sha,
                "languages": ["c"], "requires": ["Node.js"]
            }]
        })
        .to_string()
    }

    #[test]
    fn parse_index_valid_and_fields() {
        let sha = "a".repeat(64);
        let list = parse_index(&index_json("ydev-cpp", "1.0.0", "ydev-cpp-1.0.0.json", &sha)).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "ydev-cpp");
        assert_eq!(list[0].min_app_version.as_deref(), Some("1.6.0"));
        assert_eq!(list[0].requires, vec!["Node.js"]);
        assert_eq!(list[0].languages, vec!["c"]);
    }

    #[test]
    fn parse_index_rejects_broken_structure() {
        assert!(parse_index("{ not json").is_err());
        assert!(parse_index("[]").is_err());
        assert!(parse_index(r#"{"version":2,"extensions":[]}"#).is_err());
        assert!(parse_index(r#"{"version":1}"#).is_err());
    }

    #[test]
    fn parse_index_skips_invalid_entries() {
        let sha = "a".repeat(64);
        let body = serde_json::json!({
            "version": 1,
            "extensions": [
                { "id": "ok", "name": "Ok", "version": "1.0.0", "url": "ok-1.0.0.json", "sha256": sha },
                { "id": "missing-sha", "name": "X", "version": "1.0.0", "url": "x.json" },
                { "id": "../evil", "name": "X", "version": "1.0.0", "url": "x.json", "sha256": sha },
                { "id": "bad-url", "name": "X", "version": "1.0.0", "url": "../x.json", "sha256": sha },
                { "id": "bad-url2", "name": "X", "version": "1.0.0", "url": "https://evil.example/x.json", "sha256": sha },
                { "id": "bad-sha", "name": "X", "version": "1.0.0", "url": "x.json", "sha256": "zz" }
            ]
        })
        .to_string();
        let list = parse_index(&body).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "ok");
    }

    #[test]
    fn verify_sha256_cases() {
        let data = b"merhaba";
        let good = hex_sha(data);
        assert!(verify_sha256(data, &good));
        assert!(verify_sha256(data, &good.to_uppercase()));
        assert!(!verify_sha256(data, &"0".repeat(64)));
        assert!(!verify_sha256(b"baska", &good));
        assert!(!verify_sha256(data, "kisa"));
        assert!(!verify_sha256(data, ""));
    }

    #[test]
    fn is_safe_rel_rules() {
        for ok in ["snippets.json", "a/b.json", "dir/sub/c.txt"] {
            assert!(is_safe_rel(ok), "{ok}");
        }
        for bad in [
            "", "../x", "/etc/x", "a/../../b", "a/..", "./x", "a//b", "a\\b", "C:/x", "x\0y", "extension.json", "..",
        ] {
            assert!(!is_safe_rel(bad), "{bad:?}");
        }
    }

    fn dir_is_empty(p: &Path) -> bool {
        fs::read_dir(p).map(|mut d| d.next().is_none()).unwrap_or(true)
    }

    #[test]
    fn write_bundle_rejects_unsafe_paths_and_writes_nothing() {
        for bad in ["../x", "/etc/x", "a/../../b", "ok.json\\..\\x"] {
            let d = tempfile::tempdir().unwrap();
            let root = d.path().join("extensions");
            let bundle = bundle_json("e", serde_json::json!({ "good.json": "{}", bad: "x" }));
            assert!(write_bundle(&root, "e", &bundle).is_err(), "{bad}");
            assert!(!root.join("e").exists(), "{bad}: kurulum oluşmamalı");
            assert!(dir_is_empty(&root), "{bad}: geçici klasör kalmamalı");
            assert!(!d.path().join("x").exists());
        }
    }

    #[test]
    fn write_bundle_rejects_id_mismatch_and_bad_manifest() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let bundle = bundle_json("other", serde_json::json!({}));
        assert!(write_bundle(&root, "e", &bundle).is_err());
        assert!(write_bundle(&root, "../e", &bundle_json("../e", serde_json::json!({}))).is_err());
        assert!(write_bundle(&root, "e", "{ bozuk").is_err());
        assert!(write_bundle(&root, "e", r#"{"files":{}}"#).is_err());
        // name eksik: yükleyici reddeder, geçici klasör temizlenir
        let nameless = r#"{"manifest":{"id":"e"},"files":{}}"#;
        assert!(write_bundle(&root, "e", nameless).is_err());
        assert!(!root.join("e").exists());
        assert!(dir_is_empty(&root));
    }

    #[test]
    fn write_bundle_rejects_oversize_file_and_bundle() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let big = "a".repeat(MAX_BUNDLE_FILE_BYTES + 1);
        assert!(write_bundle(&root, "e", &bundle_json("e", serde_json::json!({ "big.txt": big }))).is_err());
        let huge = "a".repeat(MAX_BUNDLE_BYTES + 1);
        assert!(write_bundle(&root, "e", &huge).is_err());
        assert!(!root.join("e").exists());
    }

    #[test]
    fn write_bundle_installs_and_overwrites() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let b1 = bundle_json("e", serde_json::json!({ "snippets.json": "{\"a\":1}", "sub/dir/x.txt": "x" }));
        write_bundle(&root, "e", &b1).unwrap();
        assert_eq!(fs::read_to_string(root.join("e/snippets.json")).unwrap(), "{\"a\":1}");
        assert_eq!(fs::read_to_string(root.join("e/sub/dir/x.txt")).unwrap(), "x");
        assert!(list_in(&root).iter().all(|e| e.error.is_none()));
        // ikinci çağrı üzerine yazar; eski dosya kalmaz
        let b2 = bundle_json("e", serde_json::json!({ "snippets.json": "{\"a\":2}" }));
        write_bundle(&root, "e", &b2).unwrap();
        assert_eq!(fs::read_to_string(root.join("e/snippets.json")).unwrap(), "{\"a\":2}");
        assert!(!root.join("e/sub").exists());
        let names: Vec<_> = fs::read_dir(&root).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(names.len(), 1, "geçici/yedek klasör kalmamalı: {names:?}");
    }

    #[test]
    fn failed_overwrite_keeps_previous_install() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        write_bundle(&root, "e", &bundle_json("e", serde_json::json!({ "keep.txt": "eski" }))).unwrap();
        let bad = bundle_json("e", serde_json::json!({ "../x": "y" }));
        assert!(write_bundle(&root, "e", &bad).is_err());
        assert_eq!(fs::read_to_string(root.join("e/keep.txt")).unwrap(), "eski");
    }

    #[test]
    fn list_hides_temp_dirs() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir_all(d.path().join(".tmp-x-1")).unwrap();
        assert!(list_in(d.path()).is_empty());
    }

    #[test]
    fn index_cache_used_only_on_network_error() {
        let d = tempfile::tempdir().unwrap();
        let cache = d.path().join("cache").join(INDEX_CACHE);
        let sha = "b".repeat(64);
        let body = index_json("e", "1.0.0", "e-1.0.0.json", &sha);
        // ağ yok, önbellek yok: anlaşılır hata
        let err = index_with_cache(|| Err("bağlantı yok".into()), &cache).unwrap_err();
        assert!(err.contains("Kütüphaneye ulaşılamadı"), "{err}");
        // başarılı: önbelleğe yazılır
        assert_eq!(index_with_cache(|| Ok(body.clone()), &cache).unwrap().len(), 1);
        // ağ hatası: önbellekten döner
        assert_eq!(index_with_cache(|| Err("bağlantı yok".into()), &cache).unwrap().len(), 1);
        // bozuk JSON gelirse hata (önbelleğe geçilmez) ve önbellek bozulmaz
        assert!(index_with_cache(|| Ok("{ bozuk".into()), &cache).is_err());
        assert_eq!(index_with_cache(|| Err("x".into()), &cache).unwrap().len(), 1);
    }

    fn fake_fetch<'a>(
        index: String,
        bundle: Vec<u8>,
    ) -> impl Fn(&str, usize) -> Result<Vec<u8>, String> + 'a {
        move |name, limit| {
            let data = if name == "index.json" { index.clone().into_bytes() } else { bundle.clone() };
            if data.len() > limit {
                return Err("sınır aşıldı".into());
            }
            Ok(data)
        }
    }

    #[test]
    fn install_with_happy_path() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let bundle = bundle_json("e", serde_json::json!({ "snippets.json": "{}" })).into_bytes();
        let index = index_json("e", "1.2.0", "e-1.2.0.json", &hex_sha(&bundle));
        let info = install_with(&root, "e", "1.2.0", &fake_fetch(index, bundle)).unwrap();
        assert_eq!(info.id, "e");
        assert!(info.error.is_none());
        assert!(root.join("e/snippets.json").is_file());
    }

    #[test]
    fn install_with_sha_mismatch_writes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        let bundle = bundle_json("e", serde_json::json!({})).into_bytes();
        let index = index_json("e", "1.0.0", "e-1.0.0.json", &"0".repeat(64));
        let err = install_with(&root, "e", "1.0.0", &fake_fetch(index, bundle)).unwrap_err();
        assert!(err.contains("sha256"), "{err}");
        assert!(!root.exists() || dir_is_empty(&root));
    }

    #[test]
    fn install_with_rejects_id_mismatch_version_mismatch_unknown_and_oversize() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("extensions");
        // paketin manifest.id'si istenenden farklı (sha doğru)
        let bundle = bundle_json("baska", serde_json::json!({})).into_bytes();
        let index = index_json("e", "1.0.0", "e-1.0.0.json", &hex_sha(&bundle));
        assert!(install_with(&root, "e", "1.0.0", &fake_fetch(index.clone(), bundle.clone())).is_err());
        // sürüm uyuşmazlığı
        assert!(install_with(&root, "e", "9.9.9", &fake_fetch(index.clone(), bundle.clone())).is_err());
        // indekste yok
        assert!(install_with(&root, "x", "1.0.0", &fake_fetch(index.clone(), bundle)).is_err());
        // 2 MB üstü paket (sınırı fetch uygular) ve güvensiz id
        let huge = vec![b'a'; MAX_BUNDLE_BYTES + 1];
        let idx = index_json("e", "1.0.0", "e-1.0.0.json", &hex_sha(&huge));
        assert!(install_with(&root, "e", "1.0.0", &fake_fetch(idx.clone(), huge.clone())).is_err());
        let always = move |_: &str, _: usize| -> Result<Vec<u8>, String> { Ok(huge.clone()) };
        assert!(install_with(&root, "e", "1.0.0", &always).is_err());
        assert!(install_with(&root, "../e", "1.0.0", &fake_fetch(idx, vec![])).is_err());
        // bozuk indeks
        let broken = fake_fetch("{ bozuk".into(), vec![]);
        assert!(install_with(&root, "e", "1.0.0", &broken).is_err());
        assert!(!root.join("e").exists());
    }
}
