use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};
use crate::env_helpers::{find_binary, get_binary_version, get_enhanced_path, sanitize_std_cmd};
use crate::platform;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AgentCliInfo {
    pub id: String,
    pub name: String,
    pub binary: String,
    pub npm_package: Option<String>,
    pub is_installed: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    pub description: String,
    pub install_cmd: String,
    pub bypass_cmd: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AgentEnvironmentStatus {
    pub node_installed: bool,
    pub node_version: Option<String>,
    pub npm_installed: bool,
    pub npm_version: Option<String>,
    pub agents: Vec<AgentCliInfo>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AgentInstallResult {
    pub success: bool,
    pub agent_id: String,
    pub message: String,
    pub output: String,
}


/// Ajan başına sabit kurulum bilgisi. Adresler ve paket adları satıcı belgelerinden alınmıştır.
struct AgentSpec {
    id: &'static str,
    name: &'static str,
    /// Kullanıcıya gösterilen kısa ad (sonuç mesajları).
    short_name: &'static str,
    binary: &'static str,
    npm_package: Option<&'static str>,
    brew_cask: &'static str,
    winget_id: Option<&'static str>,
    unix_script_url: &'static str,
    unix_script_shell: &'static str,
    windows_script_url: &'static str,
    /// Kurulum betiği sırasında verilen ortam değişkenleri (arayüzden etkileşimsiz çalışma).
    script_env: &'static [(&'static str, &'static str)],
    description: &'static str,
    bypass_cmd: &'static str,
}

const AGENTS: [AgentSpec; 3] = [
    // 1. Google Antigravity (AGY)
    AgentSpec {
        id: "agy",
        name: "Google Antigravity (AGY)",
        short_name: "Google Antigravity (AGY)",
        binary: "agy",
        npm_package: None,
        brew_cask: "antigravity-cli",
        winget_id: None,
        unix_script_url: "https://antigravity.google/cli/install.sh",
        unix_script_shell: "bash",
        windows_script_url: "https://antigravity.google/cli/install.ps1",
        script_env: &[],
        description: "Google'un agentic platform CLI'ı, Zettelkasten hafıza ve araç yürütme çekirdeği.",
        bypass_cmd: "agy --dangerously-skip-permissions",
    },
    // 2. Anthropic Claude Code
    AgentSpec {
        id: "claude",
        name: "Anthropic Claude Code",
        short_name: "Claude Code",
        binary: "claude",
        npm_package: Some("@anthropic-ai/claude-code"),
        brew_cask: "claude-code",
        winget_id: Some("Anthropic.ClaudeCode"),
        unix_script_url: "https://claude.ai/install.sh",
        unix_script_shell: "bash",
        windows_script_url: "https://claude.ai/install.ps1",
        script_env: &[],
        description: "Anthropic Claude Code terminal kodlama ve proje mimarisi ajanı.",
        bypass_cmd: "claude --dangerously-skip-permissions",
    },
    // 3. OpenAI Codex CLI
    AgentSpec {
        id: "codex",
        name: "OpenAI Codex CLI",
        short_name: "OpenAI Codex CLI",
        binary: "codex",
        npm_package: Some("@openai/codex"),
        brew_cask: "codex",
        winget_id: None,
        unix_script_url: "https://chatgpt.com/codex/install.sh",
        unix_script_shell: "sh",
        windows_script_url: "https://chatgpt.com/codex/install.ps1",
        script_env: &[("CODEX_NON_INTERACTIVE", "1")],
        description: "OpenAI Codex CLI yerel kodlama ve komut satırı ajanı.",
        bypass_cmd: "codex --dangerously-bypass-approvals-and-sandbox",
    },
];

/// "Terminalde aç" için satıcının belgelediği yerel kurulum komutu (Node/npm gerektirmez).
fn terminal_install_cmd(spec: &AgentSpec, windows: bool) -> String {
    if !windows {
        format!("curl -fsSL {} | {}", spec.unix_script_url, spec.unix_script_shell)
    } else if spec.id == "codex" {
        format!("powershell -ExecutionPolicy ByPass -c \"irm {} | iex\"", spec.windows_script_url)
    } else {
        format!("irm {} | iex", spec.windows_script_url)
    }
}

/// Arayüzden çalıştırılan betik. `curl ... | bash` indirme hatasını yutar (boru hattı 0 döner),
/// bu yüzden Unix'te betik önce indirilir, sonra yorumlayıcıya verilir.
fn native_script(spec: &AgentSpec, windows: bool) -> String {
    if windows {
        return format!("irm {} | iex", spec.windows_script_url);
    }
    format!(
        "set -e\n\
         if command -v curl >/dev/null 2>&1; then s=$(curl -fsSL {url})\n\
         elif command -v wget >/dev/null 2>&1; then s=$(wget -qO- {url})\n\
         else echo 'curl veya wget bulunamadı. Önce birini kurun.' >&2; exit 1; fi\n\
         printf '%s\\n' \"$s\" | {shell}",
        url = spec.unix_script_url,
        shell = spec.unix_script_shell
    )
}

/// Kurulu bir ikilinin hangi yöntemle kurulduğu; güncelleme aynı yöntemle yapılır ki ikinci bir
/// kopya oluşmasın.
#[derive(Debug, PartialEq)]
enum InstallMethod {
    Native,
    BrewCask(String),
    BrewFormula(String),
    Npm { prefix: Option<PathBuf> },
    Winget,
    SystemPackage,
    OtherManager(&'static str),
}

/// `path`: PATH'te bulunan dosya, `real`: sembolik bağları çözülmüş hali.
fn detect_install_method(path: &Path, real: &Path) -> InstallMethod {
    let norm = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let (path_s, real_s) = (norm(path), norm(real));
    let component_after = |marker: &str| {
        real_s
            .split_once(marker)
            .and_then(|(_, rest)| rest.split('/').next())
            .map(str::to_string)
    };

    if let Some(cask) = component_after("/Caskroom/") {
        return InstallMethod::BrewCask(cask);
    }
    for (marker, manager) in [("/.bun/", "bun"), ("/.volta/", "Volta"), ("/shims/", "asdf/mise")] {
        if path_s.contains(marker) || real_s.contains(marker) {
            return InstallMethod::OtherManager(manager);
        }
    }
    if let Some(formula) = component_after("/Cellar/") {
        if !formula.starts_with("node") {
            return InstallMethod::BrewFormula(formula);
        }
    }
    if let Some((prefix, _)) = real_s.split_once("/lib/node_modules/") {
        return InstallMethod::Npm { prefix: Some(PathBuf::from(prefix)) };
    }
    let lower = path_s.to_ascii_lowercase();
    if real_s.contains("/node_modules/") || (lower.ends_with(".cmd") && lower.contains("/npm/")) {
        // Windows'ta npm kabukları doğrudan prefix dizinine yazılır.
        return InstallMethod::Npm { prefix: path.parent().map(Path::to_path_buf) };
    }
    if lower.contains("/winget/") {
        return InstallMethod::Winget;
    }
    if path_s.starts_with("/usr/bin/") || path_s.starts_with("/bin/") {
        return InstallMethod::SystemPackage;
    }
    InstallMethod::Native
}

#[derive(Debug, PartialEq)]
enum Step {
    /// Satıcının yerel kurulum betiği.
    Script,
    Run { program: PathBuf, args: Vec<String> },
}

impl Step {
    fn run(program: impl Into<PathBuf>, args: &[&str]) -> Step {
        Step::Run { program: program.into(), args: args.iter().map(|a| a.to_string()).collect() }
    }
}

/// Sistemde bulunan paket yöneticileri.
#[derive(Default)]
struct Tools {
    brew: Option<PathBuf>,
    npm: Option<PathBuf>,
    winget: Option<PathBuf>,
}

const WINGET_FLAGS: [&str; 4] = [
    "-e",
    "--accept-package-agreements",
    "--accept-source-agreements",
    "--disable-interactivity",
];

fn winget_step(winget: &Path, verb: &str, id: &str) -> Step {
    let mut args = vec![verb, "--id", id];
    args.extend(WINGET_FLAGS);
    Step::run(winget, &args)
}

fn npm_step(npm: &Path, package: &str, prefix: Option<&Path>) -> Step {
    let package = format!("{package}@latest");
    match prefix {
        Some(p) => Step::run(npm, &["install", "-g", "--prefix", &p.to_string_lossy(), &package]),
        None => Step::run(npm, &["install", "-g", &package]),
    }
}

/// Sıfırdan kurulum: önce Node gerektirmeyen yerel betik, başarısız olursa mevcut paket yöneticileri.
fn install_steps(spec: &AgentSpec, tools: &Tools, home: &Path, macos: bool, windows: bool) -> Vec<Step> {
    let mut steps = vec![Step::Script];
    // macOS üzerinde Homebrew fallback
    if let (true, Some(brew)) = (macos, &tools.brew) {
        steps.push(Step::run(brew, &["install", "--cask", spec.brew_cask]));
    }
    if let (true, Some(winget), Some(id)) = (windows, &tools.winget, spec.winget_id) {
        steps.push(winget_step(winget, "install", id));
    }
    // Native betik başarısız olursa ve npm varsa ~/.local altına kurmayı dene
    // (Windows'ta npm'in varsayılan %APPDATA%\npm prefix'i kullanılır.)
    if let (Some(npm), Some(package)) = (&tools.npm, spec.npm_package) {
        let local_prefix = home.join(".local");
        steps.push(npm_step(npm, package, (!windows).then_some(local_prefix.as_path())));
    }
    steps
}

fn update_steps(spec: &AgentSpec, bin: &Path, method: &InstallMethod, tools: &Tools) -> Result<Vec<Step>, String> {
    let missing = |tool: &str| {
        format!("{} {} ile kurulmuş ancak {} bulunamadı.", spec.short_name, tool, tool)
    };
    Ok(match method {
        InstallMethod::Native => match spec.id {
            // AGY betiği kurulu ikiliyi görünce hiçbir şey yapmadan çıkar; güncelleme `agy update` ile.
            "agy" => vec![Step::run(bin, &["update"])],
            "claude" => vec![Step::run(bin, &["update"]), Step::Script],
            _ => vec![Step::Script],
        },
        InstallMethod::BrewCask(cask) => {
            let brew = tools.brew.as_ref().ok_or_else(|| missing("brew"))?;
            vec![Step::run(brew, &["upgrade", "--cask", cask])]
        }
        InstallMethod::BrewFormula(formula) => {
            let brew = tools.brew.as_ref().ok_or_else(|| missing("brew"))?;
            vec![Step::run(brew, &["upgrade", formula])]
        }
        InstallMethod::Npm { prefix } => {
            let package = spec.npm_package.ok_or_else(|| {
                format!("{} için resmi npm paketi yok: {}", spec.short_name, bin.display())
            })?;
            let npm = tools.npm.as_ref().ok_or_else(|| missing("npm"))?;
            vec![npm_step(npm, package, prefix.as_deref())]
        }
        InstallMethod::Winget => {
            let (Some(winget), Some(id)) = (&tools.winget, spec.winget_id) else {
                return Err(format!("{} winget ile kurulmuş; terminalden `winget upgrade` ile güncelleyin.", spec.short_name));
            };
            vec![winget_step(winget, "upgrade", id)]
        }
        InstallMethod::SystemPackage => {
            return Err(format!(
                "{} sistem paket yöneticisiyle kurulmuş ({}). Yönetici yetkisi gerektiği için terminalden güncelleyin (apt, dnf, apk veya pacman).",
                spec.short_name,
                bin.display()
            ));
        }
        InstallMethod::OtherManager(manager) => {
            return Err(format!(
                "{} {} ile yönetiliyor ({}). Güncellemeyi {} üzerinden yapın.",
                spec.short_name,
                manager,
                bin.display(),
                manager
            ));
        }
    })
}

/// Satıcı betiklerine verilen PATH. `~/.local/bin` uygulama tarafından eklenmişse çıkarılır: aksi
/// halde betik dizini zaten PATH'te sanıp kullanıcının kabuk profiline eklemez.
fn installer_path(enhanced: &str, original: &str, local_bin: &str, separator: char) -> String {
    if original.split(separator).any(|p| p == local_bin) {
        return enhanced.to_string();
    }
    enhanced
        .split(separator)
        .filter(|p| *p != local_bin)
        .collect::<Vec<_>>()
        .join(&separator.to_string())
}

#[tauri::command]
pub fn check_agent_environment() -> Result<AgentEnvironmentStatus, String> {
    let node_bin = find_binary("node");
    let node_installed = node_bin.is_some();
    let node_version = node_bin.as_deref().and_then(|p| get_binary_version(p, &["-v"]));

    let npm_bin = find_binary("npm");
    let npm_installed = npm_bin.is_some();
    let npm_version = npm_bin.as_deref().and_then(|p| get_binary_version(p, &["-v"]));

    let agents = AGENTS
        .iter()
        .map(|spec| {
            let bin = find_binary(spec.binary);
            AgentCliInfo {
                id: spec.id.into(),
                name: spec.name.into(),
                binary: spec.binary.into(),
                npm_package: spec.npm_package.map(Into::into),
                is_installed: bin.is_some(),
                version: bin.as_deref().and_then(|p| get_binary_version(p, &["--version"])),
                path: bin.map(|p| p.to_string_lossy().to_string()),
                description: spec.description.into(),
                install_cmd: terminal_install_cmd(spec, cfg!(target_os = "windows")),
                bypass_cmd: Some(spec.bypass_cmd.into()),
            }
        })
        .collect();

    Ok(AgentEnvironmentStatus {
        node_installed,
        node_version,
        npm_installed,
        npm_version,
        agents,
    })
}

fn run_clean_shell(script: &str, enhanced_path: &str, envs: &[(&str, &str)]) -> Result<(bool, String), String> {
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = platform::hidden_command("powershell");
        c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script]);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = {
        let shell_bin = if find_binary("bash").is_some() { "bash" } else { "sh" };
        let mut c = platform::hidden_command(shell_bin);
        c.args(["-c", script]);
        c
    };
    cmd.envs(envs.iter().copied());
    capture(cmd, enhanced_path)
}

fn capture(mut cmd: std::process::Command, path: &str) -> Result<(bool, String), String> {
    cmd.env("PATH", path);
    sanitize_std_cmd(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| format!("Kurulum komutu çalıştırılamadı: {}", e))?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    Ok((out.status.success(), combined))
}

fn run_step(spec: &AgentSpec, step: &Step, home: &Path) -> (String, bool, String) {
    let windows = cfg!(target_os = "windows");
    let enhanced = get_enhanced_path();
    let separator = if windows { ';' } else { ':' };
    let (label, result) = match step {
        Step::Script => {
            let original = std::env::var("PATH").unwrap_or_default();
            let local_bin = home.join(".local").join("bin");
            let path = installer_path(&enhanced, &original, &local_bin.to_string_lossy(), separator);
            (
                terminal_install_cmd(spec, windows),
                run_clean_shell(&native_script(spec, windows), &path, spec.script_env),
            )
        }
        Step::Run { program, args } => {
            let mut cmd = platform::hidden_command(&program.to_string_lossy());
            cmd.args(args);
            // npm `#!/usr/bin/env node` ile çalışır: yanındaki node önce bulunmalı.
            let path = match program.parent() {
                Some(dir) => format!("{}{}{}", dir.display(), separator, enhanced),
                None => enhanced,
            };
            (format!("{} {}", program.display(), args.join(" ")), capture(cmd, &path))
        }
    };
    match result {
        Ok((ok, out)) => (label, ok, out),
        Err(e) => (label, false, e),
    }
}

#[tauri::command]
pub async fn install_agent_cli(agent_id: String, force_update: Option<bool>) -> Result<AgentInstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || install_agent_cli_sync(agent_id, force_update.unwrap_or(false)))
        .await
        .map_err(|e| format!("Kurulum görevi hatası: {}", e))?
}

fn failure_hint(spec: &AgentSpec, tools: &Tools) -> String {
    match spec.id {
        "agy" => {
            let aur_helper = ["yay", "paru"].into_iter().find(|h| find_binary(h).is_some());
            aur_helper
                .map(|h| format!("\nİpucu (Arch Linux): Terminalde `{h} -S antigravity-cli` ile kurabilirsiniz."))
                .unwrap_or_default()
        }
        "claude" if tools.npm.is_some() => {
            "\nİpucu: npm 12 kurulum betiklerini atlar; `claude --version` çalışmıyorsa terminalden yerel kurulumu kullanın.".into()
        }
        _ => String::new(),
    }
}

/// Resmi betik başarıyla bittiyse yedek yönteme geçmek ikinci bir kopya kurar.
fn stop_after_unverified(step: &Step) -> bool {
    matches!(step, Step::Script)
}

/// Güncelleme yeni kopyayı `~/.local/bin` altına koyduysa ama PATH'te eski ikili öndeyse.
fn is_shadowed(found: &Path, found_ver: &str, local: &Path, local_ver: Option<&str>) -> bool {
    found != local && local_ver.is_some_and(|v| v != found_ver)
}

fn install_agent_cli_sync(agent_id: String, force_update: bool) -> Result<AgentInstallResult, String> {
    let spec = AGENTS
        .iter()
        .find(|a| a.id == agent_id)
        .ok_or_else(|| format!("Bilinmeyen ajan: {}", agent_id))?;
    let home = dirs::home_dir().ok_or_else(|| "Kullanıcı ev dizini bulunamadı.".to_string())?;
    let working = || {
        let bin = find_binary(spec.binary)?;
        let version = get_binary_version(&bin, &["--version"])?;
        Some((bin, version))
    };
    let done = |message: String, output: String| AgentInstallResult {
        success: true,
        agent_id: spec.id.into(),
        message,
        output,
    };

    let existing = find_binary(spec.binary);
    if !force_update {
        if let Some((bin, ver)) = working() {
            return Ok(done(
                format!("{} zaten kurulu ve aktif ({})", spec.short_name, ver),
                format!("Konum: {}", bin.display()),
            ));
        }
    }

    let mut tools = Tools {
        brew: find_binary("brew"),
        npm: find_binary("npm"),
        winget: find_binary("winget"),
    };
    let steps = match &existing {
        Some(bin) if force_update => {
            let real = std::fs::canonicalize(bin).unwrap_or_else(|_| bin.clone());
            let method = detect_install_method(bin, &real);
            // Güncellemede, paketi kuran npm'i (aynı prefix) tercih et.
            if let InstallMethod::Npm { prefix: Some(prefix) } = &method {
                let own = prefix.join("bin").join("npm");
                if own.is_file() {
                    tools.npm = Some(own);
                }
            }
            update_steps(spec, bin, &method, &tools)?
        }
        _ => install_steps(spec, &tools, &home, cfg!(target_os = "macos"), cfg!(target_os = "windows")),
    };

    let mut log = String::new();
    for step in &steps {
        let (label, ok, out) = run_step(spec, step, &home);
        if !log.is_empty() {
            log.push_str("\n\n");
        }
        log.push_str(&format!("$ {label}\n{out}"));
        if !ok {
            continue;
        }
        if let Some((bin, ver)) = working() {
            if force_update {
                let local = home.join(".local").join("bin").join(spec.binary);
                let local_ver = get_binary_version(&local, &["--version"]);
                if is_shadowed(&bin, &ver, &local, local_ver.as_deref()) {
                    return Err(format!(
                        "{} yeni sürümü {} konumuna kuruldu ancak PATH'te eski kopya önde: {}. Eski kopyayı silip yeniden deneyin.\n{}",
                        spec.short_name,
                        local.display(),
                        bin.display(),
                        log
                    ));
                }
            }
            return Ok(done(
                format!(
                    "{} {} ({})",
                    spec.short_name,
                    if force_update { "güncellendi" } else { "kuruldu" },
                    ver
                ),
                format!("{log}\n\nKonum: {}", bin.display()),
            ));
        }
        log.push_str("\nKomut tamamlandı ancak çalışan ikili dosya doğrulanamadı.");
        if let Some(bin) = find_binary(spec.binary) {
            log.push_str(&format!(" `{} --version` başarısız; bozuk dosyayı silip yeniden deneyin.", bin.display()));
        }
        if stop_after_unverified(step) {
            break;
        }
    }

    Err(format!(
        "{} {} başarısız.{}\n{}",
        spec.short_name,
        if force_update { "güncellemesi" } else { "kurulumu" },
        failure_hint(spec, &tools),
        log
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn successful_script_does_not_fall_back_to_a_second_copy() {
        assert!(stop_after_unverified(&Step::Script));
        assert!(!stop_after_unverified(&Step::run(Path::new("brew"), &["install"])));
    }

    #[test]
    fn native_copy_behind_an_older_binary_is_reported() {
        let local = Path::new("/home/u/.local/bin/codex");
        let old = Path::new("/usr/local/bin/codex");
        assert!(is_shadowed(old, "codex 1.0", local, Some("codex 2.0")));
        assert!(!is_shadowed(old, "codex 2.0", local, Some("codex 2.0")));
        assert!(!is_shadowed(local, "codex 2.0", local, Some("codex 2.0")));
        assert!(!is_shadowed(old, "codex 1.0", local, None));
    }

    fn spec(id: &str) -> &'static AgentSpec {
        AGENTS.iter().find(|a| a.id == id).unwrap()
    }

    fn all_tools() -> Tools {
        Tools {
            brew: Some("/opt/homebrew/bin/brew".into()),
            npm: Some("/usr/local/bin/npm".into()),
            winget: Some("winget.exe".into()),
        }
    }

    fn method(path: &str, real: &str) -> InstallMethod {
        detect_install_method(Path::new(path), Path::new(real))
    }

    #[test]
    fn every_agent_installs_natively_without_package_managers() {
        for a in &AGENTS {
            for (macos, windows) in [(true, false), (false, false), (false, true)] {
                let steps = install_steps(a, &Tools::default(), Path::new("/h"), macos, windows);
                assert_eq!(steps, vec![Step::Script], "{}", a.id);
            }
            assert!(!terminal_install_cmd(a, false).contains("npm"));
            assert!(!terminal_install_cmd(a, true).contains("npm"));
        }
    }

    #[test]
    fn terminal_commands_match_vendor_docs() {
        assert_eq!(terminal_install_cmd(spec("codex"), false), "curl -fsSL https://chatgpt.com/codex/install.sh | sh");
        assert_eq!(terminal_install_cmd(spec("codex"), true), "powershell -ExecutionPolicy ByPass -c \"irm https://chatgpt.com/codex/install.ps1 | iex\"");
        assert_eq!(terminal_install_cmd(spec("claude"), false), "curl -fsSL https://claude.ai/install.sh | bash");
        assert_eq!(terminal_install_cmd(spec("claude"), true), "irm https://claude.ai/install.ps1 | iex");
        assert_eq!(terminal_install_cmd(spec("agy"), false), "curl -fsSL https://antigravity.google/cli/install.sh | bash");
        assert_eq!(terminal_install_cmd(spec("agy"), true), "irm https://antigravity.google/cli/install.ps1 | iex");
        assert_eq!(spec("codex").bypass_cmd, "codex --dangerously-bypass-approvals-and-sandbox");
    }

    #[cfg(unix)]
    #[test]
    fn native_script_fails_when_download_fails() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("ydd_fakecurl_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let curl = dir.join("curl");
        let run = |body: &str| {
            std::fs::write(&curl, body).unwrap();
            std::fs::set_permissions(&curl, std::fs::Permissions::from_mode(0o755)).unwrap();
            std::process::Command::new("/bin/sh")
                .args(["-c", &native_script(spec("codex"), false)])
                .env("PATH", format!("{}:/bin:/usr/bin", dir.display()))
                .output()
                .unwrap()
        };
        assert!(!run("#!/bin/sh\nexit 22\n").status.success());
        let ok = run("#!/bin/sh\necho 'echo calisti-%s'\n");
        assert!(ok.status.success());
        assert_eq!(String::from_utf8_lossy(&ok.stdout).trim(), "calisti-%s");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fallbacks_follow_the_native_script() {
        let home = Path::new("/h");
        let mac = install_steps(spec("codex"), &all_tools(), home, true, false);
        assert_eq!(mac[0], Step::Script);
        assert_eq!(mac[1], Step::run("/opt/homebrew/bin/brew", &["install", "--cask", "codex"]));
        assert_eq!(
            mac[2],
            Step::run("/usr/local/bin/npm", &["install", "-g", "--prefix", &home.join(".local").to_string_lossy(), "@openai/codex@latest"])
        );
        let win = install_steps(spec("claude"), &all_tools(), home, false, true);
        assert!(matches!(&win[1], Step::Run { args, .. } if args[..3] == ["install", "--id", "Anthropic.ClaudeCode"]));
        assert_eq!(win[2], Step::run("/usr/local/bin/npm", &["install", "-g", "@anthropic-ai/claude-code@latest"]));
        assert_eq!(install_steps(spec("agy"), &all_tools(), home, false, false), vec![Step::Script]);
    }

    #[test]
    fn detects_install_method_from_location() {
        assert_eq!(method("/usr/local/bin/claude", "/usr/local/Caskroom/claude-code/2.1.0/claude"), InstallMethod::BrewCask("claude-code".into()));
        assert_eq!(method("/opt/homebrew/bin/claude", "/opt/homebrew/Caskroom/claude-code@latest/2.1.0/claude"), InstallMethod::BrewCask("claude-code@latest".into()));
        assert_eq!(method("/opt/homebrew/bin/codex", "/opt/homebrew/Cellar/codex/1.0/bin/codex"), InstallMethod::BrewFormula("codex".into()));
        assert_eq!(
            method("/opt/homebrew/bin/codex", "/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js"),
            InstallMethod::Npm { prefix: Some("/opt/homebrew".into()) }
        );
        assert!(matches!(method("C:/Users/u/AppData/Roaming/npm/codex.cmd", "C:/Users/u/AppData/Roaming/npm/codex.cmd"), InstallMethod::Npm { .. }));
        assert_eq!(method("C:/Users/u/AppData/Local/Microsoft/WinGet/Links/claude.exe", "C:/x/claude.exe"), InstallMethod::Winget);
        assert_eq!(method("/usr/bin/claude", "/usr/bin/claude"), InstallMethod::SystemPackage);
        assert_eq!(method("/h/.bun/bin/codex", "/h/.bun/install/global/node_modules/@openai/codex/bin/codex.js"), InstallMethod::OtherManager("bun"));
        assert_eq!(method("/h/.local/bin/claude", "/h/.local/share/claude/versions/2.1.0"), InstallMethod::Native);
        assert_eq!(method("/h/.local/bin/codex", "/h/.codex/packages/standalone/releases/1/bin/codex"), InstallMethod::Native);
    }

    #[test]
    fn updates_use_the_original_install_method() {
        let bin = Path::new("/h/.local/bin/x");
        let tools = all_tools();
        assert_eq!(update_steps(spec("agy"), bin, &InstallMethod::Native, &tools).unwrap(), vec![Step::run(bin, &["update"])]);
        assert_eq!(update_steps(spec("claude"), bin, &InstallMethod::Native, &tools).unwrap(), vec![Step::run(bin, &["update"]), Step::Script]);
        assert_eq!(update_steps(spec("codex"), bin, &InstallMethod::Native, &tools).unwrap(), vec![Step::Script]);
        assert_eq!(
            update_steps(spec("claude"), bin, &InstallMethod::BrewCask("claude-code@latest".into()), &tools).unwrap(),
            vec![Step::run("/opt/homebrew/bin/brew", &["upgrade", "--cask", "claude-code@latest"])]
        );
        assert!(update_steps(spec("codex"), bin, &InstallMethod::Npm { prefix: None }, &Tools::default()).is_err());
        assert!(update_steps(spec("claude"), bin, &InstallMethod::SystemPackage, &tools).is_err());
    }

    #[test]
    fn installer_path_hides_only_app_added_local_bin() {
        assert_eq!(installer_path("/usr/bin:/h/.local/bin:/bin", "/usr/bin:/bin", "/h/.local/bin", ':'), "/usr/bin:/bin");
        assert_eq!(installer_path("/h/.local/bin:/bin", "/h/.local/bin:/bin", "/h/.local/bin", ':'), "/h/.local/bin:/bin");
    }
}
