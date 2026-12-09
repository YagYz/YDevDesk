//! Editör dosya komutları: yalnızca açılan klasör (`root`) altında çalışır.

use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const BINARY_SNIFF_BYTES: usize = 8192;
const HIDDEN_DIRS: [&str; 4] = [".git", "node_modules", "target", "dist"];

/// `rel`'i `root` altında çözer. `..`, mutlak yol ve sembolik bağ çıkışı reddedilir.
/// Var olmayan hedefler (yeni dosya) kabul edilir: var olan en yakın ata kanonikleştirilir.
pub(crate) fn resolve_in_root(root: &str, rel: &str) -> Result<PathBuf, String> {
    let canon_root = std::fs::canonicalize(root)
        .map_err(|e| format!("Klasör bulunamadı: {}", e))?;
    if rel.starts_with('/') || rel.starts_with('\\') || Path::new(rel).is_absolute() {
        return Err("Mutlak yol kullanılamaz.".to_string());
    }
    let mut parts: Vec<std::ffi::OsString> = Vec::new();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(p) => parts.push(p.to_os_string()),
            Component::CurDir => {}
            _ => return Err("Geçersiz yol: '..' veya mutlak yol kullanılamaz.".to_string()),
        }
    }
    let mut existing = canon_root.clone();
    let mut idx = 0;
    while idx < parts.len() {
        let next = existing.join(&parts[idx]);
        if std::fs::symlink_metadata(&next).is_ok() {
            existing = std::fs::canonicalize(&next)
                .map_err(|e| format!("Yol çözümlenemedi: {}", e))?;
            if !existing.starts_with(&canon_root) {
                return Err("Yol klasörün dışına çıkıyor.".to_string());
            }
            idx += 1;
        } else {
            break;
        }
    }
    let mut out = existing;
    for p in &parts[idx..] {
        out.push(p);
    }
    Ok(out)
}

fn mtime_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Serialize, Debug, Clone)]
pub struct DirEntryInfo {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Serialize, Debug, Clone)]
pub struct FileContent {
    pub content: String,
    pub mtime_ms: u64,
}

#[tauri::command]
pub fn list_dir(root: String, rel: String, show_hidden: bool) -> Result<Vec<DirEntryInfo>, String> {
    let dir = resolve_in_root(&root, &rel)?;
    let rd = std::fs::read_dir(&dir).map_err(|e| format!("Klasör okunamadı: {}", e))?;
    let mut out = Vec::new();
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !show_hidden && HIDDEN_DIRS.contains(&name.as_str()) {
            continue;
        }
        // Sembolik bağ hedefini izle; kırık bağ dosya sayılır.
        let meta = std::fs::metadata(entry.path()).or_else(|_| entry.metadata());
        let (is_dir, size) = match meta {
            Ok(m) => (m.is_dir(), if m.is_dir() { 0 } else { m.len() }),
            Err(_) => (false, 0),
        };
        out.push(DirEntryInfo { name, is_dir, size });
    }
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(out)
}

#[tauri::command]
pub fn read_file(root: String, rel: String) -> Result<FileContent, String> {
    let path = resolve_in_root(&root, &rel)?;
    let meta = std::fs::metadata(&path).map_err(|e| format!("Dosya okunamadı: {}", e))?;
    if meta.is_dir() {
        return Err("Bu bir klasör, dosya değil.".to_string());
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err("Dosya çok büyük (5 MB üstü)".to_string());
    }
    let bytes = std::fs::read(&path).map_err(|e| format!("Dosya okunamadı: {}", e))?;
    let sniff = &bytes[..bytes.len().min(BINARY_SNIFF_BYTES)];
    if sniff.contains(&0) {
        return Err("İkili dosya açılamaz".to_string());
    }
    let content = String::from_utf8(bytes).map_err(|_| "Dosya UTF-8 değil".to_string())?;
    Ok(FileContent { content, mtime_ms: mtime_ms(&meta) })
}

#[tauri::command]
pub fn write_file(
    root: String,
    rel: String,
    content: String,
    expected_mtime_ms: Option<u64>,
) -> Result<u64, String> {
    let path = resolve_in_root(&root, &rel)?;
    match path.parent() {
        Some(p) if p.is_dir() => {}
        _ => return Err("Üst klasör bulunamadı.".to_string()),
    }
    if let (Some(expected), Ok(meta)) = (expected_mtime_ms, std::fs::metadata(&path)) {
        if mtime_ms(&meta) != expected {
            return Err("MTIME_CONFLICT".to_string());
        }
    }
    std::fs::write(&path, content).map_err(|e| format!("Dosya yazılamadı: {}", e))?;
    let meta = std::fs::metadata(&path).map_err(|e| format!("Dosya bilgisi alınamadı: {}", e))?;
    Ok(mtime_ms(&meta))
}

#[tauri::command]
pub fn stat_file(root: String, rel: String) -> Result<Option<u64>, String> {
    let path = resolve_in_root(&root, &rel)?;
    match std::fs::metadata(&path) {
        Ok(m) => Ok(Some(mtime_ms(&m))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Dosya bilgisi alınamadı: {}", e)),
    }
}

/// Sürükle-bırakla gelen mutlak yolun türü: "file", "dir" ya da "none".
#[tauri::command]
pub fn classify_path(path: String) -> String {
    match std::fs::metadata(path.trim()) {
        Ok(m) if m.is_dir() => "dir",
        Ok(m) if m.is_file() => "file",
        _ => "none",
    }
    .to_string()
}

/// Ad doğrulaması: boş değil, `/` `\` `\0` içermez, `.`/`..` değil.
pub(crate) fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', '\0'])
}

/// Girdinin (dosya/klasör) yolunu çözer; son bileşen sembolik bağ ise izlenmez
/// (silme/yeniden adlandırma bağın kendisine uygulanır). `root` kendisi hata verir.
fn resolve_entry(root: &str, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    let name = rel_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| is_valid_name(n))
        .ok_or_else(|| "Geçersiz ad veya açılan klasörün kendisi.".to_string())?;
    let parent_rel = rel_path.parent().and_then(|p| p.to_str()).unwrap_or("");
    let parent = resolve_in_root(root, parent_rel)?;
    Ok(parent.join(name))
}

fn exists_nofollow(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok()
}

#[tauri::command]
pub fn create_entry(root: String, rel: String, is_dir: bool) -> Result<(), String> {
    let path = resolve_entry(&root, &rel)?;
    if exists_nofollow(&path) {
        return Err("Bu ad zaten var.".to_string());
    }
    match path.parent() {
        Some(p) if p.is_dir() => {}
        _ => return Err("Üst klasör bulunamadı.".to_string()),
    }
    if is_dir {
        std::fs::create_dir(&path).map_err(|e| format!("Klasör oluşturulamadı: {}", e))
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map(|_| ())
            .map_err(|e| format!("Dosya oluşturulamadı: {}", e))
    }
}

#[tauri::command]
pub fn rename_entry(root: String, from_rel: String, to_rel: String) -> Result<(), String> {
    if from_rel.trim().is_empty() || to_rel.trim().is_empty() {
        return Err("Yol boş olamaz.".to_string());
    }
    let from = resolve_entry(&root, &from_rel)?;
    let to = resolve_entry(&root, &to_rel)?;
    if !exists_nofollow(&from) {
        return Err("Kaynak bulunamadı.".to_string());
    }
    if exists_nofollow(&to) {
        return Err("Hedef zaten var.".to_string());
    }
    if to.starts_with(&from) {
        return Err("Bir klasör kendi içine taşınamaz.".to_string());
    }
    match to.parent() {
        Some(p) if p.is_dir() => {}
        _ => return Err("Hedef üst klasör bulunamadı.".to_string()),
    }
    std::fs::rename(&from, &to).map_err(|e| format!("Yeniden adlandırılamadı: {}", e))
}

#[tauri::command]
pub fn delete_entry(root: String, rel: String, permanent: bool) -> Result<(), String> {
    let path = resolve_entry(&root, &rel)?;
    let meta = std::fs::symlink_metadata(&path).map_err(|_| "Öğe bulunamadı.".to_string())?;
    if !permanent {
        return trash::delete(&path).map_err(|e| format!("Çöp kutusuna taşınamadı: {}", e));
    }
    if meta.is_dir() {
        std::fs::remove_dir_all(&path).map_err(|e| format!("Klasör silinemedi: {}", e))
    } else {
        std::fs::remove_file(&path).map_err(|e| format!("Dosya silinemedi: {}", e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn s(p: &std::path::Path) -> String {
        p.to_string_lossy().to_string()
    }

    #[test]
    fn resolve_rejects_parent_and_absolute() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        assert!(resolve_in_root(&root, "../x").is_err());
        assert!(resolve_in_root(&root, "a/../../x").is_err());
        assert!(resolve_in_root(&root, "/etc/passwd").is_err());
        assert!(resolve_in_root(&root, "").is_ok());
    }

    #[test]
    fn resolve_accepts_new_nested_target() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        let p = resolve_in_root(&root, "yeni/klasor/dosya.txt").unwrap();
        assert!(p.starts_with(fs::canonicalize(d.path()).unwrap()));
    }

    #[cfg(unix)]
    #[test]
    fn resolve_rejects_symlink_escape() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join("link")).unwrap();
        let root = s(d.path());
        assert!(resolve_in_root(&root, "link/x").is_err());
        assert!(resolve_in_root(&root, "link").is_err());
    }

    #[test]
    fn list_dir_sorts_and_hides() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join("zeta")).unwrap();
        fs::create_dir(d.path().join(".git")).unwrap();
        fs::create_dir(d.path().join("node_modules")).unwrap();
        fs::write(d.path().join("Banana.txt"), "x").unwrap();
        fs::write(d.path().join("apple.txt"), "xy").unwrap();
        let root = s(d.path());
        let names: Vec<String> = list_dir(root.clone(), "".into(), false)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, vec!["zeta", "apple.txt", "Banana.txt"]);
        let all = list_dir(root, "".into(), true).unwrap();
        assert_eq!(all.len(), 5);
        assert!(all[0].is_dir);
        assert_eq!(all.iter().find(|e| e.name == "apple.txt").unwrap().size, 2);
    }

    #[test]
    fn read_file_errors() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        fs::write(d.path().join("big.txt"), vec![b'a'; 5 * 1024 * 1024 + 1]).unwrap();
        assert_eq!(
            read_file(root.clone(), "big.txt".into()).unwrap_err(),
            "Dosya çok büyük (5 MB üstü)"
        );
        fs::write(d.path().join("bin.dat"), [1u8, 0, 2]).unwrap();
        assert_eq!(
            read_file(root.clone(), "bin.dat".into()).unwrap_err(),
            "İkili dosya açılamaz"
        );
        fs::write(d.path().join("bad.txt"), [0xffu8, 0xfe, 0x41]).unwrap();
        assert_eq!(
            read_file(root.clone(), "bad.txt".into()).unwrap_err(),
            "Dosya UTF-8 değil"
        );
        fs::write(d.path().join("ok.txt"), "merhaba ğ").unwrap();
        let fc = read_file(root, "ok.txt".into()).unwrap();
        assert_eq!(fc.content, "merhaba ğ");
        assert!(fc.mtime_ms > 0);
    }

    #[test]
    fn write_file_mtime_conflict() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        fs::write(d.path().join("a.txt"), "eski").unwrap();
        let m = stat_file(root.clone(), "a.txt".into()).unwrap().unwrap();
        assert_eq!(
            write_file(root.clone(), "a.txt".into(), "x".into(), Some(m + 1000)).unwrap_err(),
            "MTIME_CONFLICT"
        );
        assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(), "eski");
        let new_m = write_file(root.clone(), "a.txt".into(), "yeni".into(), Some(m)).unwrap();
        assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(), "yeni");
        assert_eq!(stat_file(root.clone(), "a.txt".into()).unwrap(), Some(new_m));
        // üst klasör yok -> hata, oluşturmaz
        assert!(write_file(root, "yok/a.txt".into(), "x".into(), None).is_err());
        assert!(!d.path().join("yok").exists());
    }

    #[test]
    fn stat_missing_is_none() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(stat_file(s(d.path()), "yok.txt".into()).unwrap(), None);
    }

    #[test]
    fn valid_names() {
        assert!(is_valid_name("a.txt"));
        for bad in ["", "a/b", "a\\b", "..", ".", "a\0b"] {
            assert!(!is_valid_name(bad), "{:?}", bad);
        }
    }

    #[test]
    fn create_file_and_dir() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        create_entry(root.clone(), "a.txt".into(), false).unwrap();
        create_entry(root.clone(), "sub".into(), true).unwrap();
        create_entry(root.clone(), "sub/b.txt".into(), false).unwrap();
        assert!(d.path().join("a.txt").is_file());
        assert!(d.path().join("sub/b.txt").is_file());
        assert!(create_entry(root.clone(), "a.txt".into(), false).is_err());
        assert!(create_entry(root.clone(), "sub".into(), true).is_err());
        assert!(create_entry(root.clone(), "yok/c.txt".into(), false).is_err());
        assert!(!d.path().join("yok").exists());
        for bad in ["", "..", "../x", "sub/.."] {
            assert!(create_entry(root.clone(), bad.into(), false).is_err(), "{:?}", bad);
        }
    }

    #[test]
    fn rename_rules() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        fs::write(d.path().join("a.txt"), "1").unwrap();
        fs::write(d.path().join("b.txt"), "2").unwrap();
        fs::create_dir(d.path().join("dir")).unwrap();
        rename_entry(root.clone(), "a.txt".into(), "c.txt".into()).unwrap();
        assert!(d.path().join("c.txt").is_file() && !d.path().join("a.txt").exists());
        assert!(rename_entry(root.clone(), "c.txt".into(), "b.txt".into()).is_err());
        assert!(rename_entry(root.clone(), "c.txt".into(), "../x.txt".into()).is_err());
        assert!(rename_entry(root.clone(), "c.txt".into(), "".into()).is_err());
        assert!(rename_entry(root.clone(), "".into(), "z".into()).is_err());
        assert!(rename_entry(root.clone(), "dir".into(), "dir/ic".into()).is_err());
        assert!(rename_entry(root.clone(), "yok".into(), "z".into()).is_err());
        rename_entry(root, "c.txt".into(), "dir/c.txt".into()).unwrap();
        assert!(d.path().join("dir/c.txt").is_file());
    }

    #[test]
    fn delete_permanent_and_root_guard() {
        let d = tempfile::tempdir().unwrap();
        let root = s(d.path());
        fs::write(d.path().join("a.txt"), "1").unwrap();
        fs::create_dir_all(d.path().join("dir/ic")).unwrap();
        fs::write(d.path().join("dir/ic/x.txt"), "1").unwrap();
        delete_entry(root.clone(), "a.txt".into(), true).unwrap();
        delete_entry(root.clone(), "dir".into(), true).unwrap();
        assert!(!d.path().join("a.txt").exists() && !d.path().join("dir").exists());
        // root koruması (çöp kutusu yolu için de): hiçbir şey silinmemeli
        for rel in ["", ".", "./"] {
            assert!(delete_entry(root.clone(), rel.into(), true).is_err());
            assert!(delete_entry(root.clone(), rel.into(), false).is_err());
        }
        assert!(d.path().exists());
        assert!(delete_entry(root, "yok".into(), true).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn delete_symlink_keeps_target() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep.txt"), "x").unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join("link")).unwrap();
        delete_entry(s(d.path()), "link".into(), true).unwrap();
        assert!(!d.path().join("link").exists());
        assert!(outside.path().join("keep.txt").is_file());
    }
}
