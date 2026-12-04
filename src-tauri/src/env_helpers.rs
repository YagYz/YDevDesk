use std::path::{Path, PathBuf};
use crate::platform;

pub fn get_enhanced_path() -> String {
    let current_path = std::env::var("PATH").unwrap_or_default();
    let home = dirs::home_dir().unwrap_or_default();
    let env_dir = |key: &str| {
        std::env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if cfg!(target_os = "windows") {
        build_windows_path(
            &home,
            &current_path,
            env_dir("APPDATA").as_deref(),
            env_dir("LOCALAPPDATA").as_deref(),
            env_dir("ProgramFiles").as_deref(),
        )
    } else {
        build_unix_path(&home, &current_path)
    }
}

fn push_unique(parts: &mut Vec<String>, value: String) {
    if !value.is_empty() && !parts.contains(&value) {
        parts.push(value);
    }
}

/// `~/.nvm/versions/node/*/bin` dizinleri, en yeni sürüm başta (sayısal sıralama: v22 > v9).
fn nvm_node_bins(home: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(home.join(".nvm").join("versions").join("node")) else {
        return Vec::new();
    };
    let mut found: Vec<(Vec<u64>, PathBuf)> = entries
        .flatten()
        .map(|e| {
            let version = e
                .file_name()
                .to_string_lossy()
                .trim_start_matches('v')
                .split('.')
                .map(|n| n.parse().unwrap_or(0))
                .collect();
            (version, e.path().join("bin"))
        })
        .filter(|(_, p)| p.is_dir())
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|(_, p)| p).collect()
}

pub(crate) fn build_unix_path(home: &Path, current_path: &str) -> String {
    // Yerel kurulum betikleri buraya yazar; kurulumdan önce açılan terminaller de görsün diye
    // dizin henüz yokken bile PATH'e eklenir.
    let local_bin = home.join(".local").join("bin");
    let mut candidates = vec![
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/usr/bin"),
        PathBuf::from("/bin"),
        PathBuf::from("/opt/claude-code/bin"),
        PathBuf::from("/opt/Antigravity"),
        PathBuf::from("/opt/homebrew/bin"),
        local_bin.clone(),
        home.join(".npm-global").join("bin"),
        home.join(".cargo").join("bin"),
        home.join(".volta").join("bin"),
        home.join(".nvm").join("current").join("bin"),
        home.join(".fnm").join("aliases").join("default").join("bin"),
        home.join(".local").join("share").join("fnm").join("aliases").join("default").join("bin"),
        PathBuf::from("/usr/local/sbin"),
        PathBuf::from("/usr/sbin"),
        PathBuf::from("/sbin"),
    ];

    // nvm 'current' sembolik bağı yoksa kurulu en güncel Node sürümünü ekle
    let mut nvm_bins = nvm_node_bins(home).into_iter();
    if let Some(latest) = nvm_bins.next() {
        candidates.push(latest);
    }

    // Kullanıcının PATH sıralamasını ezmemesi gereken yedek konumlar: mevcut PATH'ten sonra gelir.
    let mut fallbacks = vec![
        PathBuf::from("/opt/homebrew/sbin"),
        PathBuf::from("/home/linuxbrew/.linuxbrew/bin"),
        home.join(".bun").join("bin"),
        home.join(".asdf").join("shims"),
        home.join(".local").join("share").join("mise").join("shims"),
        home.join("Library").join("Application Support").join("fnm").join("aliases").join("default").join("bin"),
    ];
    fallbacks.extend(nvm_bins);

    let mut parts: Vec<String> = Vec::new();
    for c in &candidates {
        if c.exists() || *c == local_bin {
            push_unique(&mut parts, c.to_string_lossy().to_string());
        }
    }
    for p in current_path.split(':') {
        push_unique(&mut parts, p.to_string());
    }
    for c in &fallbacks {
        if c.exists() {
            push_unique(&mut parts, c.to_string_lossy().to_string());
        }
    }
    parts.join(":")
}

/// Windows PATH'i `;` ile ayrılır. Çalışan süreç kurulum sonrası kayıt defterine yazılan PATH'i
/// görmediği için yerel kurulum dizinleri her zaman eklenir.
pub(crate) fn build_windows_path(
    home: &Path,
    current_path: &str,
    appdata: Option<&Path>,
    local_appdata: Option<&Path>,
    program_files: Option<&Path>,
) -> String {
    let mut extra = vec![home.join(".local").join("bin"), home.join(".cargo").join("bin")];
    if let Some(local) = local_appdata {
        extra.push(local.join("agy").join("bin"));
        extra.push(local.join("Programs").join("OpenAI").join("Codex").join("bin"));
        extra.push(local.join("Microsoft").join("WinGet").join("Links"));
        extra.push(local.join("Programs"));
    }
    if let Some(roaming) = appdata {
        extra.push(roaming.join("npm"));
    }
    if let Some(pf) = program_files {
        extra.push(pf.join("nodejs"));
    }

    let mut parts: Vec<String> = Vec::new();
    for p in current_path.split(';') {
        push_unique(&mut parts, p.to_string());
    }
    for c in &extra {
        push_unique(&mut parts, c.to_string_lossy().to_string());
    }
    parts.join(";")
}

/// AppImage çalışma zamanının enjekte ettiği (PYTHONHOME, PYTHONPATH, LD_LIBRARY_PATH vb.)
/// mount içi ortam değişkenlerini temizleyerek sistem ikili dosyalarının bozulmasını önler.
pub(crate) fn appimage_env_actions() -> Vec<(&'static str, Option<String>)> {
    let appdir = std::env::var("APPDIR").unwrap_or_default();
    let is_mount_path = |val: &str| -> bool {
        (!appdir.is_empty() && val.starts_with(&appdir)) || val.starts_with("/tmp/.mount_")
    };

    const SINGLE_VARS: &[&str] = &[
        "PYTHONHOME",
        "GSETTINGS_SCHEMA_DIR",
        "GIO_MODULE_DIR",
        "GTK_PATH",
        "GDK_PIXBUF_MODULE_FILE",
        "GDK_PIXBUF_MODULEDIR",
        "QT_PLUGIN_PATH",
        "GST_PLUGIN_SYSTEM_PATH",
        "GST_PLUGIN_SCANNER",
        "LD_PRELOAD",
    ];
    const LIST_VARS: &[&str] = &[
        "PYTHONPATH",
        "LD_LIBRARY_PATH",
        "PERLLIB",
        "PERL5LIB",
        "XDG_DATA_DIRS",
    ];

    let mut actions = Vec::new();
    for &key in SINGLE_VARS {
        if let Ok(val) = std::env::var(key) {
            if is_mount_path(&val) {
                actions.push((key, None));
            }
        }
    }
    for &key in LIST_VARS {
        if let Ok(val) = std::env::var(key) {
            let parts: Vec<&str> = val.split(':').collect();
            if parts.iter().any(|p| is_mount_path(p)) {
                let kept: Vec<&str> = parts
                    .into_iter()
                    .filter(|p| !p.is_empty() && !is_mount_path(p))
                    .collect();
                if kept.is_empty() {
                    actions.push((key, None));
                } else {
                    actions.push((key, Some(kept.join(":"))));
                }
            }
        }
    }
    actions
}

pub(crate) fn sanitize_std_cmd(cmd: &mut std::process::Command) {
    for (key, val) in appimage_env_actions() {
        match val {
            Some(v) => {
                cmd.env(key, v);
            }
            None => {
                cmd.env_remove(key);
            }
        }
    }
}


pub(crate) fn find_binary(name: &str) -> Option<std::path::PathBuf> {
    platform::find_binary(name)
}

pub(crate) fn get_binary_version(bin: &std::path::Path, args: &[&str]) -> Option<String> {
    let mut cmd = platform::hidden_command(&bin.to_string_lossy());
    cmd.args(args).env("PATH", get_enhanced_path());
    sanitize_std_cmd(&mut cmd);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if !err.is_empty() {
            return Some(err.lines().next().unwrap_or(&err).trim().to_string());
        }
        return None;
    }
    let first_line = s.lines().next().unwrap_or(&s).trim().to_string();
    Some(first_line)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(tag: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("ydd_path_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        home
    }

    #[test]
    fn unix_path_has_local_bin_before_it_exists_and_keeps_current_entries() {
        let home = temp_home("local");
        let path = build_unix_path(&home, "/usr/bin:/custom/bin");
        let parts: Vec<&str> = path.split(':').collect();
        let local = home.join(".local/bin").to_string_lossy().to_string();
        assert!(parts.contains(&local.as_str()));
        assert!(parts.contains(&"/custom/bin"));
        assert_eq!(parts.iter().filter(|p| **p == "/usr/bin").count(), 1);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn unix_path_orders_nvm_versions_numerically() {
        let home = temp_home("nvm");
        for v in ["v9.11.2", "v22.1.0", "v26.13.1"] {
            std::fs::create_dir_all(home.join(".nvm/versions/node").join(v).join("bin")).unwrap();
        }
        let path = build_unix_path(&home, "/custom/bin");
        let pos = |needle: &str| path.split(':').position(|p| p.contains(needle)).unwrap();
        assert!(pos("v26.13.1") < pos("/custom/bin"), "en güncel sürüm önde olmalı: {path}");
        assert!(pos("/custom/bin") < pos("v22.1.0"));
        assert!(pos("v22.1.0") < pos("v9.11.2"));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn windows_path_keeps_drive_letters_and_adds_installer_dirs() {
        let path = build_windows_path(
            Path::new("C:\\Users\\u"),
            "C:\\Windows;C:\\Windows\\System32",
            Some(Path::new("C:\\Users\\u\\AppData\\Roaming")),
            Some(Path::new("C:\\Users\\u\\AppData\\Local")),
            None,
        );
        let parts: Vec<&str> = path.split(';').collect();
        assert_eq!(&parts[..2], &["C:\\Windows", "C:\\Windows\\System32"]);
        let norm: Vec<String> = parts.iter().map(|p| p.replace('\\', "/")).collect();
        for suffix in [".local/bin", "Local/agy/bin", "Local/Programs/OpenAI/Codex/bin", "Roaming/npm", "Microsoft/WinGet/Links"] {
            assert!(norm.iter().any(|p| p.ends_with(suffix)), "{suffix} eksik: {path}");
        }
    }
}
