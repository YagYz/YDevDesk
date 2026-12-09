use std::collections::HashMap;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};

use crate::plugins::{is_safe_id, open_dir_in_file_manager};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ThemeBackground {
    /// Tema klasörü içindeki görsel dosya adı (alt dizin / `..` yasak).
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub fit: Option<String>,
    #[serde(default)]
    pub blur: Option<f64>,
    #[serde(default)]
    pub dim: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ThemeOpacity {
    #[serde(default)]
    pub surface: Option<f64>,
    #[serde(default)]
    pub terminal: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct TerminalOptions {
    #[serde(default)]
    pub font_size: Option<f64>,
    #[serde(default)]
    pub cursor_style: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ThemeEditor {
    /// Sözdizimi renk geçersiz kılmaları: `string`, `comment`, `keyword`, `function`, `type` … → `#rrggbb`.
    #[serde(default)]
    pub tokens: Option<HashMap<String, String>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ThemeManifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub builtin: bool,
    /// Klasör temasında `themes/` altındaki klasör adı (id'den farklı olabilir); düz `.json` temasında boş.
    #[serde(default)]
    pub dir: Option<String>,
    pub vars: HashMap<String, String>,
    #[serde(default)]
    pub terminal: Option<HashMap<String, String>>,
    #[serde(default)]
    pub background: Option<ThemeBackground>,
    #[serde(default)]
    pub opacity: Option<ThemeOpacity>,
    #[serde(default)]
    pub terminal_options: Option<TerminalOptions>,
    #[serde(default)]
    pub editor: Option<ThemeEditor>,
}

fn themes_root_dir() -> PathBuf {
    crate::ydevdesk_config_dir().join("themes")
}

fn make_map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

pub(crate) fn builtin_themes() -> Vec<ThemeManifest> {
    vec![
        ThemeManifest {
            id: "deep-navy".to_string(),
            name: "Deep Navy & Petrol".to_string(),
            description: "YDevDesk varsayılan koyu lacivert ve petrol teması.".to_string(),
            author: "YDevDesk".to_string(),
            builtin: true,
            vars: make_map(&[
                ("--bg", "#06090e"),
                ("--surface", "#0a111a"),
                ("--surface-raised", "#0f1926"),
                ("--border", "#162638"),
                ("--border-glow", "#1f3a56"),
                ("--accent", "#00d2ff"),
                ("--petrol", "#00838f"),
                ("--txt-main", "#f0f6fc"),
                ("--txt-muted", "#7d8b99"),
                ("--txt-dim", "#475569"),
                ("--ok", "#2ed573"),
                ("--warn", "#ffa502"),
                ("--err", "#ff6b81"),
            ]),
            terminal: Some(make_map(&[
                ("background", "#06090e"),
                ("foreground", "#f0f6fc"),
                ("cursor", "#00d2ff"),
                ("selectionBackground", "#1f3a56"),
            ])),
            ..Default::default()
        },
        ThemeManifest {
            id: "midnight-violet".to_string(),
            name: "Midnight Violet".to_string(),
            description: "Derin gece moru ve neon lila vurgular.".to_string(),
            author: "YDevDesk".to_string(),
            builtin: true,
            vars: make_map(&[
                ("--bg", "#09070f"),
                ("--surface", "#120e1d"),
                ("--surface-raised", "#1a142a"),
                ("--border", "#2a1f42"),
                ("--border-glow", "#3e2d63"),
                ("--accent", "#a78bfa"),
                ("--petrol", "#7c3aed"),
                ("--txt-main", "#f5f3ff"),
                ("--txt-muted", "#9c8fb8"),
                ("--txt-dim", "#5b4f78"),
                ("--ok", "#34d399"),
                ("--warn", "#fbbf24"),
                ("--err", "#fb7185"),
            ]),
            terminal: Some(make_map(&[
                ("background", "#09070f"),
                ("foreground", "#f5f3ff"),
                ("cursor", "#a78bfa"),
                ("selectionBackground", "#3e2d63"),
            ])),
            ..Default::default()
        },
        ThemeManifest {
            id: "emerald-matrix".to_string(),
            name: "Emerald Terminal".to_string(),
            description: "Klasik zümrüt yeşili terminal estetiği.".to_string(),
            author: "YDevDesk".to_string(),
            builtin: true,
            vars: make_map(&[
                ("--bg", "#050b08"),
                ("--surface", "#09140f"),
                ("--surface-raised", "#0f2018"),
                ("--border", "#173326"),
                ("--border-glow", "#214d38"),
                ("--accent", "#10b981"),
                ("--petrol", "#047857"),
                ("--txt-main", "#ecfdf5"),
                ("--txt-muted", "#7ca392"),
                ("--txt-dim", "#426656"),
                ("--ok", "#4ade80"),
                ("--warn", "#facc15"),
                ("--err", "#f87171"),
            ]),
            terminal: Some(make_map(&[
                ("background", "#050b08"),
                ("foreground", "#ecfdf5"),
                ("cursor", "#10b981"),
                ("selectionBackground", "#214d38"),
            ])),
            ..Default::default()
        },
        ThemeManifest {
            id: "amber-forge".to_string(),
            name: "Amber Forge".to_string(),
            description: "Sıcak kehribar ve koyu karbon tonları.".to_string(),
            author: "YDevDesk".to_string(),
            builtin: true,
            vars: make_map(&[
                ("--bg", "#0c0906"),
                ("--surface", "#16110c"),
                ("--surface-raised", "#211911"),
                ("--border", "#36281a"),
                ("--border-glow", "#523b24"),
                ("--accent", "#f59e0b"),
                ("--petrol", "#b45309"),
                ("--txt-main", "#fffbeb"),
                ("--txt-muted", "#a8957e"),
                ("--txt-dim", "#6b5a47"),
                ("--ok", "#4ade80"),
                ("--warn", "#fbbf24"),
                ("--err", "#f87171"),
            ]),
            terminal: Some(make_map(&[
                ("background", "#0c0906"),
                ("foreground", "#fffbeb"),
                ("cursor", "#f59e0b"),
                ("selectionBackground", "#523b24"),
            ])),
            ..Default::default()
        },
        ThemeManifest {
            id: "slate-light".to_string(),
            name: "Slate Light".to_string(),
            description: "Aydınlık çalışma ortamları için yüksek kontrastlı açık tema.".to_string(),
            author: "YDevDesk".to_string(),
            builtin: true,
            vars: make_map(&[
                ("--bg", "#f1f5f9"),
                ("--surface", "#ffffff"),
                ("--surface-raised", "#e2e8f0"),
                ("--border", "#cbd5e1"),
                ("--border-glow", "#94a3b8"),
                ("--accent", "#0284c7"),
                ("--petrol", "#0369a1"),
                ("--txt-main", "#0f172a"),
                ("--txt-muted", "#475569"),
                ("--txt-dim", "#64748b"),
                ("--ok", "#16a34a"),
                ("--warn", "#d97706"),
                ("--err", "#dc2626"),
            ]),
            terminal: Some(make_map(&[
                ("background", "#ffffff"),
                ("foreground", "#0f172a"),
                ("cursor", "#0284c7"),
                ("selectionBackground", "#bae6fd"),
            ])),
            ..Default::default()
        },
    ]
}

#[tauri::command]
pub fn list_themes() -> Vec<ThemeManifest> {
    let mut themes = builtin_themes();

    let root = themes_root_dir();
    if let Ok(entries) = std::fs::read_dir(&root) {
        let mut custom = Vec::new();
        for entry in entries.flatten() {
            let mut path = entry.path();
            let mut folder: Option<String> = None;
            if path.is_dir() {
                // Klasör teması: <id>/theme.json (+ görsel). `_user` kullanıcı görseli için ayrılmıştır.
                let name = entry.file_name().to_string_lossy().to_string();
                if !is_safe_id(&name) || name == USER_DIR {
                    continue;
                }
                folder = Some(name);
                path = path.join("theme.json");
            }
            if !path.is_file() {
                continue;
            }
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let content = match std::fs::read_to_string(&path) {
                Ok(c) => c,
                Err(_) => continue,
            };
            if let Ok(mut theme) = serde_json::from_str::<ThemeManifest>(&content) {
                if !is_safe_id(&theme.id) {
                    continue;
                }
                theme.builtin = false;
                theme.dir = folder;
                custom.push(theme);
            }
        }
        custom.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        themes.extend(custom);
    }

    themes
}

#[tauri::command]
pub fn remove_theme(theme_id: String) -> Result<(), String> {
    if !is_safe_id(&theme_id) {
        return Err("Geçersiz tema kimliği.".to_string());
    }
    let root = themes_root_dir();
    let dir_target = root.join(&theme_id);
    if dir_target.is_dir() && theme_id != USER_DIR {
        let canon_root =
            std::fs::canonicalize(&root).map_err(|e| format!("Tema dizini bulunamadı: {}", e))?;
        let canon_dir = std::fs::canonicalize(&dir_target)
            .map_err(|e| format!("Tema klasörü doğrulanamadı: {}", e))?;
        if !canon_dir.starts_with(&canon_root) || canon_dir == canon_root {
            return Err("İzin verilmeyen tema yolu.".to_string());
        }
        return std::fs::remove_dir_all(&canon_dir).map_err(|e| format!("Tema silinemedi: {}", e));
    }
    let target = root.join(format!("{}.json", theme_id));
    if !target.exists() {
        return Ok(());
    }
    let canon_root =
        std::fs::canonicalize(&root).map_err(|e| format!("Tema dizini bulunamadı: {}", e))?;
    let canon_target =
        std::fs::canonicalize(&target).map_err(|e| format!("Tema dosyası doğrulanamadı: {}", e))?;
    if !canon_target.starts_with(&canon_root) || !canon_target.is_file() {
        return Err("İzin verilmeyen tema yolu.".to_string());
    }
    std::fs::remove_file(&canon_target).map_err(|e| format!("Tema silinemedi: {}", e))
}

#[tauri::command]
pub fn create_sample_theme() -> Result<ThemeManifest, String> {
    let root = themes_root_dir();
    std::fs::create_dir_all(&root).map_err(|e| format!("Tema klasörü oluşturulamadı: {}", e))?;

    let theme = ThemeManifest {
        id: "cyber-rose".to_string(),
        name: "Cyber Rose".to_string(),
        description: "Neon pembe ve koyu obsidyen özel örnek tema.".to_string(),
        author: "YDevDesk".to_string(),
        builtin: false,
        vars: make_map(&[
            ("--bg", "#0b060a"),
            ("--surface", "#160c14"),
            ("--surface-raised", "#22121f"),
            ("--border", "#3b1c33"),
            ("--border-glow", "#5c274e"),
            ("--accent", "#f43f5e"),
            ("--petrol", "#be123c"),
            ("--txt-main", "#fff1f2"),
            ("--txt-muted", "#b88c9c"),
            ("--txt-dim", "#734d5b"),
            ("--ok", "#34d399"),
            ("--warn", "#fbbf24"),
            ("--err", "#fb7185"),
        ]),
        terminal: Some(make_map(&[
            ("background", "#0b060a"),
            ("foreground", "#fff1f2"),
            ("cursor", "#f43f5e"),
            ("selectionBackground", "#5c274e"),
        ])),
        terminal_options: Some(TerminalOptions { font_size: Some(13.0), cursor_style: Some("block".to_string()) }),
        ..Default::default()
    };

    let json = serde_json::to_string_pretty(&theme).map_err(|e| format!("JSON hatası: {}", e))?;
    std::fs::write(root.join("cyber-rose.json"), json)
        .map_err(|e| format!("Tema dosyası yazılamadı: {}", e))?;

    Ok(theme)
}

const USER_DIR: &str = "_user";
const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;

fn image_mime(name: &str) -> Option<&'static str> {
    match name.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

/// Boşluk ve Unicode (ör. "Ekran Görüntüsü.png") serbest; yol ayırıcı, `..` ve kontrol karakteri yasak.
fn is_safe_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with('.')
        && !name.contains("..")
        && !name.chars().any(|c| c == '/' || c == '\\' || c == ':' || c.is_control())
}

fn base64_encode(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Görsel yolu, sırayla: `themes/<dir>/<görsel>`, `themes/<görsel>`, `themes/<herhangi-alt-klasör>/<görsel>`
/// (düz `.json` teması + görseli komşu klasöre koyan kullanıcı). `_user` yalnızca kendi klasöründe aranır.
fn locate_theme_image(root: &std::path::Path, dir_id: &str, image: &str) -> PathBuf {
    let in_dir = root.join(dir_id).join(image);
    if in_dir.is_file() || dir_id == USER_DIR {
        return in_dir;
    }
    let in_root = root.join(image);
    if in_root.is_file() {
        return in_root;
    }
    if let Ok(rd) = std::fs::read_dir(root) {
        let mut dirs: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir() && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n != USER_DIR && is_safe_id(n)))
            .collect();
        dirs.sort();
        for d in dirs {
            let f = d.join(image);
            if f.is_file() {
                return f;
            }
        }
    }
    in_dir
}

/// Tema klasöründeki (veya `_user`) görseli doğrulayıp `data:` URL olarak döndürür.
#[tauri::command]
pub fn read_theme_image(theme_id: String, image: String) -> Result<String, String> {
    if !is_safe_id(&theme_id) || !is_safe_file_name(&image) {
        return Err("Geçersiz tema veya dosya adı.".to_string());
    }
    let mime = image_mime(&image).ok_or("Desteklenmeyen görsel türü (png/jpg/webp/gif).")?;
    let root = themes_root_dir();
    let canon_root =
        std::fs::canonicalize(&root).map_err(|e| format!("Tema dizini bulunamadı: {}", e))?;
    let canon = std::fs::canonicalize(locate_theme_image(&root, &theme_id, &image)).map_err(|e| format!("Görsel bulunamadı: {}", e))?;
    if !canon.starts_with(&canon_root) || !canon.is_file() {
        return Err("İzin verilmeyen görsel yolu.".to_string());
    }
    let len = std::fs::metadata(&canon).map_err(|e| e.to_string())?.len();
    if len > MAX_IMAGE_BYTES {
        return Err("Görsel 10 MB sınırını aşıyor.".to_string());
    }
    let bytes = std::fs::read(&canon).map_err(|e| format!("Görsel okunamadı: {}", e))?;
    Ok(format!("data:{};base64,{}", mime, base64_encode(&bytes)))
}

/// Kullanıcının seçtiği görseli `themes/_user/` altına kopyalar; dosya adını döndürür.
#[tauri::command]
pub fn import_theme_image(src_path: String) -> Result<String, String> {
    let src = PathBuf::from(src_path.trim().trim_matches('"'));
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or("Dosya uzantısı yok.")?;
    let fname = format!("background.{}", ext);
    image_mime(&fname).ok_or("Desteklenmeyen görsel türü (png/jpg/webp/gif).")?;
    let meta = std::fs::metadata(&src).map_err(|e| format!("Görsel bulunamadı: {}", e))?;
    if !meta.is_file() {
        return Err("Seçilen yol bir dosya değil.".to_string());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("Görsel 10 MB sınırını aşıyor.".to_string());
    }
    let dir = themes_root_dir().join(USER_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Klasör oluşturulamadı: {}", e))?;
    // Eski arkaplan dosyalarını temizle (uzantı değişmiş olabilir)
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let _ = std::fs::remove_file(e.path());
        }
    }
    std::fs::copy(&src, dir.join(&fname)).map_err(|e| format!("Görsel kopyalanamadı: {}", e))?;
    Ok(fname)
}

/// `themes/_user/` altındaki kullanıcı görselini siler.
#[tauri::command]
pub fn clear_user_theme_image() -> Result<(), String> {
    let dir = themes_root_dir().join(USER_DIR);
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("Silinemedi: {}", e))?;
    }
    Ok(())
}

/// Düzenleyicideki etkin görünümü `themes/<id>/` klasör teması olarak kaydeder (dışarıdan eklenen temalarla aynı biçim).
/// `image_dir`: manifest'te görsel varsa dosyanın kopyalanacağı kaynak klasör (`_user` veya mevcut tema id'si).
#[tauri::command]
pub fn save_custom_theme(mut theme: ThemeManifest, image_dir: Option<String>) -> Result<ThemeManifest, String> {
    if !is_safe_id(&theme.id) || theme.id == USER_DIR {
        return Err("Geçersiz tema kimliği (yalnızca harf, rakam, - ve _).".to_string());
    }
    if builtin_themes().iter().any(|t| t.id == theme.id) {
        return Err("Bu kimlik yerleşik bir temaya ait.".to_string());
    }
    let root = themes_root_dir();
    if root.join(&theme.id).exists() || root.join(format!("{}.json", theme.id)).exists() {
        return Err("Bu kimlikte bir tema zaten var.".to_string());
    }
    theme.builtin = false;
    if theme.author.is_empty() {
        theme.author = "Özel".to_string();
    }

    let image = theme.background.as_ref().and_then(|b| b.image.clone());
    let mut image_bytes: Option<(String, Vec<u8>)> = None;
    if let Some(name) = image {
        let src_id = image_dir.ok_or("Görsel için kaynak klasör belirtilmedi.")?;
        if !is_safe_id(&src_id) || !is_safe_file_name(&name) || image_mime(&name).is_none() {
            return Err("Geçersiz görsel adı veya kaynağı.".to_string());
        }
        let canon_root =
            std::fs::canonicalize(&root).map_err(|e| format!("Tema dizini bulunamadı: {}", e))?;
        let canon = std::fs::canonicalize(locate_theme_image(&root, &src_id, &name))
            .map_err(|e| format!("Görsel bulunamadı: {}", e))?;
        if !canon.starts_with(&canon_root) || !canon.is_file() {
            return Err("İzin verilmeyen görsel yolu.".to_string());
        }
        if std::fs::metadata(&canon).map_err(|e| e.to_string())?.len() > MAX_IMAGE_BYTES {
            return Err("Görsel 10 MB sınırını aşıyor.".to_string());
        }
        let bytes = std::fs::read(&canon).map_err(|e| format!("Görsel okunamadı: {}", e))?;
        image_bytes = Some((name, bytes));
    }

    let dir = root.join(&theme.id);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Tema klasörü oluşturulamadı: {}", e))?;
    let write = || -> Result<(), String> {
        if let Some((name, bytes)) = &image_bytes {
            std::fs::write(dir.join(name), bytes).map_err(|e| format!("Görsel yazılamadı: {}", e))?;
        }
        let json = serde_json::to_string_pretty(&theme).map_err(|e| format!("JSON hatası: {}", e))?;
        std::fs::write(dir.join("theme.json"), json).map_err(|e| format!("Tema yazılamadı: {}", e))
    };
    if let Err(e) = write() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(theme)
}

#[tauri::command]
pub fn open_themes_dir() -> Result<String, String> {
    open_dir_in_file_manager(&themes_root_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_builtins_include_deep_navy() {
        let builtins = builtin_themes();
        assert_eq!(builtins.len(), 5);
        let deep = builtins
            .iter()
            .find(|t| t.id == "deep-navy")
            .expect("deep-navy builtin theme must exist");
        assert!(deep.builtin);
        assert_eq!(deep.name, "Deep Navy & Petrol");
        assert_eq!(deep.vars.get("--bg").map(String::as_str), Some("#06090e"));
        assert_eq!(deep.vars.get("--accent").map(String::as_str), Some("#00d2ff"));
        assert!(deep.terminal.is_some());
    }

    #[test]
    fn test_base64_encode() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foob"), "Zm9vYg==");
    }

    #[test]
    fn test_safe_file_name_rejects_traversal() {
        assert!(is_safe_file_name("bg.png"));
        assert!(!is_safe_file_name("../bg.png"));
        assert!(!is_safe_file_name("a/b.png"));
        assert!(!is_safe_file_name(".hidden.png"));
        assert!(image_mime("x.svg").is_none());
        assert_eq!(image_mime("x.JPG"), Some("image/jpeg"));
    }

    #[test]
    fn test_legacy_manifest_parses() {
        let t: ThemeManifest =
            serde_json::from_str(r##"{"id":"a","name":"A","vars":{"--bg":"#000"}}"##).unwrap();
        assert!(t.background.is_none() && t.opacity.is_none());
    }

    #[test]
    fn test_save_custom_theme_rejects_bad_ids() {
        let mut t = ThemeManifest { id: "../x".into(), name: "x".into(), ..Default::default() };
        assert!(save_custom_theme(t.clone(), None).is_err());
        t.id = "deep-navy".into();
        assert!(save_custom_theme(t.clone(), None).is_err());
        t.id = USER_DIR.into();
        assert!(save_custom_theme(t, None).is_err());
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ydd-theme-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn locate_prefers_dir_then_root() {
        let root = tmp("locate");
        std::fs::create_dir_all(root.join("aloo")).unwrap();
        std::fs::write(root.join("aloo/background.jpg"), b"x").unwrap();
        std::fs::write(root.join("flat.jpg"), b"x").unwrap();
        assert_eq!(locate_theme_image(&root, "aloo", "background.jpg"), root.join("aloo/background.jpg"));
        // klasör adı ≠ tema id ya da düz json: kökteki dosyaya düşer
        assert_eq!(locate_theme_image(&root, "obsidian-cyan", "flat.jpg"), root.join("flat.jpg"));
        // düz json + görsel komşu klasörde
        assert_eq!(locate_theme_image(&root, "obsidian-cyan", "background.jpg"), root.join("aloo/background.jpg"));
        // hiçbir yerde yok: hata mesajı için beklenen yol
        assert_eq!(locate_theme_image(&root, "x", "none.png"), root.join("x/none.png"));
    }

    #[test]
    fn file_name_rules() {
        assert!(is_safe_file_name("background.jpg"));
        assert!(is_safe_file_name("Ekran Görüntüsü.png"));
        assert!(!is_safe_file_name("../x.png"));
        assert!(!is_safe_file_name("a/b.png"));
        assert!(!is_safe_file_name(".hidden.png"));
    }

    #[test]
    fn manifest_parses_docs_example_and_ignores_unknown_fields() {
        let j = r##"{"id":"obsidian-cyan","name":"Obsidian Cyan","mode":"dark","vars":{"--bg":"#0b0e14"},
          "background":{"image":"background.jpg","fit":"cover","blur":6,"dim":0.45}}"##;
        let t: ThemeManifest = serde_json::from_str(j).unwrap();
        assert_eq!(t.background.unwrap().image.as_deref(), Some("background.jpg"));
        assert!(t.dir.is_none());
    }

    /// Arkadaşın düzeni: docs örneği + klasör adı (aloo) tema id'sinden farklı. Env'e dokunan tek test.
    #[test]
    fn folder_theme_with_different_dir_name_loads_image() {
        let cfg = tmp("e2e");
        unsafe { std::env::set_var("YDEVDESK_CONFIG_DIR", &cfg) };
        let dir = cfg.join("themes/aloo");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("theme.json"),
            r##"{"id":"obsidian-cyan","name":"X","vars":{"--bg":"#000"},"background":{"image":"background.jpg"}}"##,
        )
        .unwrap();
        std::fs::write(dir.join("background.jpg"), b"\xff\xd8\xff").unwrap();
        let t = list_themes().into_iter().find(|t| t.id == "obsidian-cyan").expect("tema listelenmeli");
        assert_eq!(t.dir.as_deref(), Some("aloo"));
        let url = read_theme_image(t.dir.clone().unwrap(), "background.jpg".into()).unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,"));
        // id ile aranırsa da (eski istemci) komşu klasör taramasıyla bulunur
        assert!(read_theme_image("obsidian-cyan".into(), "background.jpg".into()).is_ok());
        unsafe { std::env::remove_var("YDEVDESK_CONFIG_DIR") };
    }
}
