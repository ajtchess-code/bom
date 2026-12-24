//! Updates from this project's own GitHub releases: look, download, check, install, open again.
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, time::Duration};

const RELEASES: &str = "https://api.github.com/repos/ajtchess-code/bom/releases?per_page=30";
const FILES: &str = "https://github.com/ajtchess-code/bom/releases/download/";
const MOST: u64 = 400_000_000;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Release { pub version: String, pub notes: String, #[serde(skip)] pub url: String, #[serde(skip)] pub sha256: String, #[serde(skip)] pub size: u64 }

/// Which file this copy of the app can replace itself with.
fn ending() -> &'static str {
    if cfg!(windows) { "-setup.exe" } else if cfg!(target_os = "macos") { ".dmg" } else if std::env::var_os("APPIMAGE").is_some() { ".AppImage" } else { ".deb" }
}
/// An address for tests, never in a released build: this app runs as administrator on Windows.
fn source() -> (String, String) {
    #[cfg(debug_assertions)]
    if let Ok(test) = std::env::var("MISFIT_REPLAY_RELEASES") { return (format!("{test}/releases"), test); }
    (RELEASES.into(), FILES.into())
}
fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(10)).timeout_read(Duration::from_secs(40)).user_agent("MisfitReplay").build()
}
fn numbers(v: &str) -> Option<Vec<u32>> { let n: Vec<u32> = v.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?; (n.len() == 3).then_some(n) }

/// The newest version above `current` that has a file for this system.
fn choose(releases: &Value, current: &str, ending: &str, files: &str) -> Option<Release> {
    releases.as_array()?.iter().filter(|r| r["draft"] != true && r["prerelease"] != true).filter_map(|r| {
        let version = r["tag_name"].as_str()?.strip_prefix("replay-v")?.to_string();
        let number = numbers(&version)?;
        let asset = r["assets"].as_array()?.iter().find(|a| a["name"].as_str().is_some_and(|n| n.ends_with(ending)))?;
        let sha256 = asset["digest"].as_str()?.strip_prefix("sha256:").filter(|h| h.len() == 64)?.to_lowercase();
        let (url, size) = (asset["browser_download_url"].as_str().filter(|u| u.starts_with(files))?.to_string(), asset["size"].as_u64().filter(|s| *s < MOST)?);
        let notes = r["body"].as_str().unwrap_or("").chars().take(400).collect();
        (Some(&number) > numbers(current).as_ref()).then_some((number, Release { version, notes, url, sha256, size }))
    }).max_by(|a, b| a.0.cmp(&b.0)).map(|r| r.1)
}
/// Ok(None) means that this is the newest version.
pub fn find() -> Result<Option<Release>, String> {
    let (list, files) = source();
    let all: Value = agent().get(&list).set("Accept", "application/vnd.github+json").call().map_err(|e| e.to_string())?.into_json().map_err(|e| e.to_string())?;
    Ok(choose(&all, env!("CARGO_PKG_VERSION"), ending(), &files))
}
fn place() -> Option<PathBuf> { if cfg!(windows) { Some(std::env::current_exe().ok()?.with_file_name("update")) } else { Some(crate::config::data().join("update")) } }
/// Removes the installer that the last update left behind.
pub fn tidy() { if let Some(dir) = place() { let _ = fs::remove_dir_all(dir); } }
/// On Windows the installer waits in the app's own folder, where only an administrator can change it.
fn folder() -> Result<PathBuf, String> {
    let dir = place().ok_or("No folder for the update.")?;
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
pub fn download(r: &Release, progress: impl Fn(u32)) -> Result<PathBuf, String> {
    let path = folder()?.join(format!("misfit-replay{}", ending()));
    let mut from = agent().get(&r.url).call().map_err(|e| e.to_string())?.into_reader().take(r.size + 1);
    let mut to = fs::File::create(&path).map_err(|e| e.to_string())?;
    let (mut hash, mut total, mut buffer) = (Sha256::new(), 0u64, vec![0u8; 1 << 16]);
    loop {
        let n = from.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        hash.update(&buffer[..n]);
        to.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
        total += n as u64;
        progress((total * 100 / r.size.max(1)).min(100) as u32);
    }
    to.sync_all().map_err(|e| e.to_string())?;
    let found: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if total != r.size || found != r.sha256 { let _ = fs::remove_file(&path); return Err("The download was damaged. Try again.".into()); }
    Ok(path)
}
/// Starts the installation. The caller closes the app right after, and the new version opens by itself.
pub fn install(path: &Path) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    #[cfg(windows)]
    {
        // The same small window, which opens the new version when it is done.
        std::process::Command::new(path).args(["/P", "/UPDATE"]).spawn().map_err(text)?;
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Some(own) = std::env::var_os("APPIMAGE").map(PathBuf::from) {
            // Beside the old file first, so that the swap is a single step.
            let new = own.with_extension("new");
            fs::copy(path, &new).map_err(text)?;
            fs::set_permissions(&new, fs::Permissions::from_mode(0o755)).map_err(text)?;
            fs::rename(&new, &own).map_err(text)?;
            again(&own)?;
        } else {
            let done = crate::capture::command("pkexec").args(["dpkg", "-i"]).arg(path).status().map_err(|_| "Install the .deb file from the download page.".to_string())?;
            if !done.success() { return Err("The update was not installed.".into()); }
            again(Path::new("/usr/bin/misfit-replay"))?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        let app = std::env::current_exe().map_err(text)?.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).ok_or("Move Misfit Replay to Applications first.")?.to_path_buf();
        let disk = path.with_file_name("disk");
        let run = |program: &str, args: &[&std::ffi::OsStr]| match crate::capture::command(program).args(args).status() { Ok(s) if s.success() => Ok(()), _ => Err("The update was not installed.".to_string()) };
        run("hdiutil", &["attach".as_ref(), "-nobrowse".as_ref(), "-readonly".as_ref(), "-mountpoint".as_ref(), disk.as_ref(), path.as_ref()])?;
        let new = app.with_extension("new");
        let _ = fs::remove_dir_all(&new);
        let copied = run("ditto", &[disk.join("Misfit Replay.app").as_ref(), new.as_ref()]);
        let _ = run("hdiutil", &["detach".as_ref(), disk.as_ref()]);
        copied?;
        let old = app.with_extension("old");
        let _ = fs::remove_dir_all(&old);
        fs::rename(&app, &old).map_err(text)?;
        if let Err(e) = fs::rename(&new, &app) { let _ = fs::rename(&old, &app); return Err(e.to_string()); }
        let _ = fs::remove_dir_all(&old);
        std::process::Command::new("sh").args(["-c", "sleep 2; open \"$0\""]).arg(&app).spawn().map_err(text)?;
    }
    Ok(())
}
#[cfg(target_os = "linux")]
fn again(program: &Path) -> Result<(), String> {
    // Wait until this copy has closed, because only one may run.
    std::process::Command::new("sh").args(["-c", "sleep 2; exec \"$0\""]).arg(program).env_remove("LD_LIBRARY_PATH").spawn().map(|_| ()).map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str, file: &str, url: &str) -> Value {
        serde_json::json!({ "tag_name": tag, "body": "New", "assets": [{ "name": "notes.txt" }, { "name": file, "digest": format!("sha256:{}", "a".repeat(64)), "size": 9, "browser_download_url": format!("{url}{file}") }] })
    }
    #[test]
    fn the_highest_version_from_this_project_is_offered() {
        let own = |tag, file| release(tag, file, FILES);
        let all = serde_json::json!([own("companion-v9.0.0", "x-setup.exe"), own("replay-v0.9.0", "a-setup.exe"), own("replay-v0.10.0", "b-setup.exe"), own("replay-v2.0.0", "only.dmg"),
            release("replay-v3.0.0", "c-setup.exe", "https://example.com/"), own("replay-v4", "d-setup.exe")]);
        let pick = |current| choose(&all, current, "-setup.exe", FILES).map(|r| r.version);
        assert_eq!(pick("0.1.0").as_deref(), Some("0.10.0"));
        assert_eq!(pick("0.10.0"), None);
        assert_eq!(choose(&all, "0.1.0", ".dmg", FILES).unwrap().version, "2.0.0");
        let mut draft = own("replay-v5.0.0", "e-setup.exe");
        draft["draft"] = true.into();
        let mut unknown = own("replay-v6.0.0", "f-setup.exe");
        unknown["assets"][1]["digest"] = Value::Null;
        assert_eq!(choose(&serde_json::json!([draft, unknown]), "0.1.0", "-setup.exe", FILES), None);
        assert_eq!(choose(&serde_json::json!({ "message": "rate limit" }), "0.1.0", "-setup.exe", FILES), None);
    }
}
