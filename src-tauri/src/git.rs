use crate::config::expand_home;

fn run_cmd(dir: &std::path::Path, prog: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(prog).args(args).current_dir(dir).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
pub fn list_git_projects(root: String) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(expand_home(&root))
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.path().join(".git").exists())
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    v.sort_by_key(|s| s.to_lowercase());
    v
}

#[tauri::command]
pub async fn get_git_status(root: String, project: String) -> Result<serde_json::Value, String> {
    if project.is_empty() || project.contains('/') || project.contains('\\') || project.contains("..") {
        return Err("Geçersiz proje adı".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root_dir = expand_home(&root);
        let dir = root_dir.join(&project);
        let canon_root = root_dir.canonicalize().map_err(|_| "Kök dizin bulunamadı".to_string())?;
        let canon_dir = dir.canonicalize().map_err(|_| "Proje dizini bulunamadı".to_string())?;
        if !canon_dir.starts_with(&canon_root) || !canon_dir.join(".git").exists() {
            return Err("Git deposu bulunamadı".to_string());
        }
        let branch = run_cmd(&dir, "git", &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let (mut ahead, mut behind) = (0i64, 0i64);
        if let Some(s) = run_cmd(&dir, "git", &["rev-list", "--left-right", "--count", "@{u}...HEAD"]) {
            let mut it = s.split_whitespace();
            behind = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
            ahead = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        }
        let changes: Vec<serde_json::Value> = run_cmd(&dir, "git", &["status", "--porcelain"])
            .unwrap_or_default()
            .lines()
            .filter_map(|l| {
                let st = l.get(..2)?;
                let p = l.get(3..)?;
                Some(serde_json::json!({ "status": st.trim(), "path": p }))
            })
            .collect();
        let last_commit = run_cmd(&dir, "git", &["log", "-1", "--pretty=%h %s"])
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        // PR durumu (gh yoksa veya oturum yoksa null)
        let pr = run_cmd(
            &dir,
            "gh",
            &["pr", "list", "--head", &branch, "--state", "all", "--limit", "1", "--json", "number,title,state,url,isDraft"],
        )
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get(0).cloned());
        Ok(serde_json::json!({
            "branch": branch,
            "ahead": ahead,
            "behind": behind,
            "changes": changes,
            "last_commit": last_commit,
            "pr": pr
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}


/// `git show HEAD:<rel>`: dosyanın HEAD'deki içeriği. İzlenmeyen/HEAD'de olmayan dosya veya
/// depo olmayan klasör için `Ok(None)`. `rel`, `fs_editor::resolve_in_root` ile doğrulanır.
#[tauri::command]
pub fn git_show_head(root: String, rel: String) -> Result<Option<String>, String> {
    let path = crate::fs_editor::resolve_in_root(&root, &rel)?;
    let canon_root = std::fs::canonicalize(&root).map_err(|e| format!("Klasör bulunamadı: {}", e))?;
    let rel_path = path
        .strip_prefix(&canon_root)
        .map_err(|_| "Yol klasörün dışına çıkıyor.".to_string())?;
    let rel_git = rel_path
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/");
    if rel_git.is_empty() {
        return Err("Dosya yolu boş.".to_string());
    }
    // `HEAD:./yol` depo köküne değil çalışma klasörüne göredir (root alt klasör olabilir).
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(&canon_root)
        .arg("show")
        .arg(format!("HEAD:./{}", rel_git))
        .output()
        .map_err(|e| format!("git çalıştırılamadı: {}", e))?;
    if !out.status.success() {
        return Ok(None);
    }
    String::from_utf8(out.stdout)
        .map(Some)
        .map_err(|_| "Dosya UTF-8 değil".to_string())
}

#[cfg(test)]
mod show_head_tests {
    use super::*;

    fn git(dir: &std::path::Path, args: &[&str]) -> bool {
        std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[test]
    fn show_head_returns_committed_content_or_none() {
        let d = tempfile::tempdir().unwrap();
        if !git(d.path(), &["--version"]) {
            eprintln!("git yok, test atlandı");
            return;
        }
        assert!(git(d.path(), &["init", "-q"]));
        std::fs::create_dir(d.path().join("src")).unwrap();
        std::fs::write(d.path().join("src/a.txt"), "eski\n").unwrap();
        assert!(git(d.path(), &["add", "."]));
        assert!(git(d.path(), &["commit", "-q", "-m", "ilk"]));
        std::fs::write(d.path().join("src/a.txt"), "yeni\n").unwrap();
        std::fs::write(d.path().join("izlenmeyen.txt"), "x").unwrap();
        let root = d.path().to_string_lossy().to_string();
        assert_eq!(git_show_head(root.clone(), "src/a.txt".into()).unwrap(), Some("eski\n".into()));
        assert_eq!(git_show_head(root.clone(), "izlenmeyen.txt".into()).unwrap(), None);
        assert_eq!(git_show_head(root.clone(), "yok.txt".into()).unwrap(), None);
        // root alt klasör olsa da yol çalışma klasörüne göre çözülür
        let sub = d.path().join("src").to_string_lossy().to_string();
        assert_eq!(git_show_head(sub, "a.txt".into()).unwrap(), Some("eski\n".into()));
        assert!(git_show_head(root.clone(), "../x".into()).is_err());
        assert!(git_show_head(root, "".into()).is_err());
    }

    #[test]
    fn show_head_outside_repo_is_none() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.txt"), "x").unwrap();
        let root = d.path().to_string_lossy().to_string();
        assert_eq!(git_show_head(root, "a.txt".into()).unwrap(), None);
    }
}
