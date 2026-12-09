use std::path::{Path, PathBuf};
use std::process::Command;

/// Creates a `Command` that suppresses console window creation on Windows.
pub fn hidden_command(program: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = Command::new(program);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new(program)
    }
}

/// Returns the user's home directory, checking `HOME`, then `USERPROFILE` on Windows, falling back to `.`.
#[allow(dead_code)]
pub fn home_dir() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            return PathBuf::from(home);
        }
    }
    #[cfg(target_os = "windows")]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            return PathBuf::from(profile);
        }
    }
    PathBuf::from(".")
}

/// Locates an executable binary by name across platform-specific search paths.
pub fn find_binary(name: &str) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let full_path = crate::get_enhanced_path();
        find_in_windows_dirs(full_path.split(';'), name)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let full_path = crate::get_enhanced_path();
        for dir in full_path.split(':') {
            let p = Path::new(dir).join(name);
            if p.is_file() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Ok(meta) = p.metadata() {
                        if meta.permissions().mode() & 0o111 != 0 {
                            return Some(p);
                        }
                    }
                }
                #[cfg(not(unix))]
                return Some(p);
            }
        }
        None
    }
}

/// Windows araması: uzantısız ad yalnızca çalıştırılabilir uzantılarla eşleşir (npm klasöründeki
/// uzantısız Unix kabuk betiği Windows'ta çalıştırılamaz).
#[allow(dead_code)]
fn find_in_windows_dirs<'a>(dirs: impl Iterator<Item = &'a str>, name: &str) -> Option<PathBuf> {
    const EXTS: [&str; 3] = [".exe", ".cmd", ".bat"];
    let lower = name.to_ascii_lowercase();
    let has_ext = EXTS.iter().any(|ext| lower.ends_with(ext));
    for dir in dirs.filter(|d| !d.is_empty()) {
        let dir = Path::new(dir);
        if has_ext {
            let direct = dir.join(name);
            if direct.is_file() {
                return Some(direct);
            }
            continue;
        }
        for ext in EXTS {
            let with_ext = dir.join(format!("{name}{ext}"));
            if with_ext.is_file() {
                return Some(with_ext);
            }
        }
    }
    None
}

/// Varsayılan kabuğun küçük harfli, `.exe`siz adı (`pwsh`, `powershell`, `cmd`, `zsh`, `bash` …).
/// Önyüz, çalıştırma komutunu kabuğun söz dizimine göre üretmek için kullanır.
#[tauri::command]
pub fn default_shell_name() -> String {
    let shell = default_shell();
    let base = shell.rsplit(['/', '\\']).next().unwrap_or(&shell).to_ascii_lowercase();
    base.strip_suffix(".exe").unwrap_or(&base).to_string()
}

/// Returns the default interactive shell for the current OS.
pub fn default_shell() -> String {
    #[cfg(target_os = "windows")]
    {
        for candidate in ["pwsh.exe", "powershell.exe", "cmd.exe"] {
            if let Some(path) = find_binary(candidate) {
                return path.to_string_lossy().to_string();
            }
        }
        "cmd.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("SHELL")
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if cfg!(target_os = "macos") {
                    "/bin/zsh".to_string()
                } else {
                    "/bin/bash".to_string()
                }
            })
    }
}

/// Plays a WAV buffer on Windows via PowerShell `Media.SoundPlayer`; no-op on other platforms.
#[allow(dead_code)]
pub fn play_wav_windows(wav_bytes: &[u8]) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let tmp_path =
            std::env::temp_dir().join(format!("ydevdesk-notify-{}.wav", std::process::id()));
        std::fs::write(&tmp_path, wav_bytes).map_err(|e| e.to_string())?;
        let escaped = tmp_path.to_string_lossy().replace('\'', "''");
        let ps_script = format!("(New-Object Media.SoundPlayer '{escaped}').PlaySync()");
        let status = hidden_command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .status()
            .map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&tmp_path);
        if !status.success() {
            return Err(format!("PowerShell sound playback failed: {status}"));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = wav_bytes;
        Ok(())
    }
}

/// AGY statusline betiği (Unix). Aynı anda birden fazla AGY oturumu betiği çağırır: son yazan kazanmasın
/// diye her konuşma ayrıca cache/statusline/<conversation_id>.json dosyasına yazılır. Geçici dosya
/// süreç başınadır ($$), eşzamanlı çağrılar birbirini ezmez. `wrap` ise kullanıcının özgün komutu
/// (agy-statusline-orig.txt) aynı girdiyle çalıştırılır ve çıktısı AGY'ye aktarılır.
pub fn agy_hook_script_unix(wrap: bool) -> String {
    let mut s = String::from(concat!(
        "#!/bin/sh\n",
        "D=\"$HOME/.gemini/antigravity-cli/cache\"\n",
        "mkdir -p \"$D/statusline\"\n",
        "T=\"$D/last_statusline.json\"\n",
        "TMP=\"$T.$$\"\n",
        "cat > \"$TMP\" || exit 0\n",
        "cp \"$TMP\" \"$T\"\n",
        "ID=$(sed -n 's/.*\"conversation_id\" *: *\"\\([0-9a-fA-F-]\\{36\\}\\)\".*/\\1/p' \"$TMP\" | head -n 1)\n",
        "if [ -n \"$ID\" ]; then cp \"$TMP\" \"$D/statusline/$ID.json\"; fi\n",
    ));
    if wrap {
        s.push_str("O=\"$HOME/.config/ydevdesk/agy-statusline-orig.txt\"\n");
        s.push_str("if [ -s \"$O\" ]; then sh -c \"$(cat \"$O\")\" < \"$TMP\"; fi\n");
    }
    s.push_str("rm -f \"$TMP\"\n");
    s
}

/// Kullanıcının kendi AGY statusline komutunu saran betiği yazar (yalnızca Unix); betik yolunu döner.
#[cfg(unix)]
pub fn write_agy_statusline_wrapper(home: &Path) -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;
    let dir = home.join(".config").join("ydevdesk");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("agy-statusline-wrap.sh");
    std::fs::write(&path, agy_hook_script_unix(true)).map_err(|e| e.to_string())?;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Writes the Antigravity statusLine hook script and returns the command string to invoke it.
pub fn write_agy_statusline_hook(home: &Path) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let hook_dir = home.join(".gemini").join("antigravity-cli").join("hooks");
        std::fs::create_dir_all(&hook_dir).map_err(|e| e.to_string())?;
        let hook_path = hook_dir.join("ydevdesk-statusline.ps1");
        let hook_script = concat!(
            "$cacheDir = Join-Path $env:USERPROFILE \".gemini\\antigravity-cli\\cache\"\n",
            "New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null\n",
            "$raw = $input | Out-String\n",
            "$raw | Out-File -FilePath (Join-Path $cacheDir \"last_statusline.json\") -Encoding utf8\n",
            "if ($raw -match '\"conversation_id\"\\s*:\\s*\"([0-9a-fA-F-]{36})\"') {\n",
            "  $dir = Join-Path $cacheDir \"statusline\"\n",
            "  New-Item -ItemType Directory -Force -Path $dir | Out-Null\n",
            "  $raw | Out-File -FilePath (Join-Path $dir ($Matches[1] + \".json\")) -Encoding utf8\n",
            "}\n",
        );
        std::fs::write(&hook_path, hook_script).map_err(|e| e.to_string())?;
        Ok(format!(
            "powershell -NoProfile -ExecutionPolicy Bypass -File \"{}\"",
            hook_path.to_string_lossy()
        ))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let hook_dir = home.join(".config").join("ydevdesk");
        std::fs::create_dir_all(&hook_dir).map_err(|e| e.to_string())?;
        let hook_path = hook_dir.join("agy-quota-hook.sh");
        let hook_script = agy_hook_script_unix(false);
        std::fs::write(&hook_path, &hook_script).map_err(|e| e.to_string())?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let perms = std::fs::Permissions::from_mode(0o755);
            std::fs::set_permissions(&hook_path, perms).map_err(|e| e.to_string())?;
        }

        Ok(hook_path.to_string_lossy().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hidden_command_program() {
        let cmd = hidden_command("echo");
        assert_eq!(cmd.get_program(), "echo");
    }

    #[test]
    fn test_home_dir_non_empty() {
        let home = home_dir();
        assert!(!home.as_os_str().is_empty());
        if let Ok(env_home) = std::env::var("HOME") {
            if !env_home.is_empty() {
                assert_eq!(home, PathBuf::from(env_home));
            }
        }
    }

    #[test]
    fn test_default_shell_non_empty() {
        let shell = default_shell();
        assert!(!shell.is_empty());
        #[cfg(not(target_os = "windows"))]
        if let Ok(env_shell) = std::env::var("SHELL") {
            if !env_shell.is_empty() {
                assert_eq!(shell, env_shell);
            }
        }
    }

    #[test]
    fn test_find_binary_existing_and_missing() {
        #[cfg(not(target_os = "windows"))]
        assert!(find_binary("sh").is_some());
        #[cfg(target_os = "windows")]
        assert!(find_binary("cmd").is_some());

        assert!(find_binary("__ydevdesk_nonexistent_binary_12345__").is_none());
    }

    #[test]
    fn windows_lookup_prefers_executable_extension_over_bare_script() {
        let dir = std::env::temp_dir().join(format!("ydd_winfind_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("codex"), "#!/bin/sh\n").unwrap();
        let d = dir.to_string_lossy().to_string();
        assert!(find_in_windows_dirs([d.as_str()].into_iter(), "codex").is_none());
        std::fs::write(dir.join("codex.cmd"), "@echo off\n").unwrap();
        assert_eq!(find_in_windows_dirs([d.as_str()].into_iter(), "codex"), Some(dir.join("codex.cmd")));
        assert_eq!(find_in_windows_dirs([d.as_str()].into_iter(), "codex.cmd"), Some(dir.join("codex.cmd")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn wrapper_script_writes_per_conversation_and_passes_through() {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let home = std::env::temp_dir().join(format!("ydd_wrapsh_{}", std::process::id()));
        std::fs::create_dir_all(home.join(".config/ydevdesk")).unwrap();
        std::fs::write(home.join(".config/ydevdesk/agy-statusline-orig.txt"), "cat | tr a-z A-Z").unwrap();
        let w = write_agy_statusline_wrapper(&home).unwrap();
        for (id, body) in [
            ("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "one"),
            ("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "two"),
        ] {
            let payload = format!(r#"{{"conversation_id":"{id}","x":"{body}"}}"#);
            let mut c = Command::new("sh").arg(&w).env("HOME", &home).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
            c.stdin.take().unwrap().write_all(payload.as_bytes()).unwrap();
            let out = c.wait_with_output().unwrap();
            assert!(String::from_utf8_lossy(&out.stdout).contains(&body.to_uppercase()), "özgün komut çıktısı geçmeli");
            let f = home.join(format!(".gemini/antigravity-cli/cache/statusline/{id}.json"));
            assert!(std::fs::read_to_string(f).unwrap().contains(body));
        }
        let left: Vec<_> = std::fs::read_dir(home.join(".gemini/antigravity-cli/cache")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert!(!left.iter().any(|n| n.contains(".json.")), "geçici dosya kalmamalı: {left:?}");
        let _ = std::fs::remove_dir_all(&home);
    }
}
