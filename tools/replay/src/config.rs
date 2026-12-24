//! Settings, folders and the key that identifies this PC to the dashboard.
use serde::{Deserialize, Serialize};
use std::{env, fs, io, path::PathBuf};

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub minutes: u32,
    pub limit_gb: u32,
    pub quality: String, // "light", "standard" or "high"
    pub hotkey: Vec<u16>, // every key that must be held, as this system numbers them
    pub share: bool,
    pub post: bool, // also show each clip in the clip channel on Discord
    pub accent: String,
    pub start_with_computer: bool,
    pub paused: bool,
    pub folder: PathBuf,
    pub game: String, // extra program name or window title, for unusual installs
    pub language: String,
    pub theme: String, // "dark", "light" or "system"
}
impl Default for Settings {
    fn default() -> Self {
        Settings {
            minutes: 20, limit_gb: 50, quality: "standard".into(), hotkey: crate::keys::DEFAULT.to_vec(), share: true, post: true,
            accent: "#5865f2".into(), start_with_computer: false, paused: false, folder: default_folder(), game: String::new(),
            language: String::new(), theme: "dark".into(),
        }
    }
}
impl Settings {
    /// Keep values from the window, or from a file edited by hand, within limits.
    pub fn tidy(mut self) -> Self {
        self.minutes = self.minutes.clamp(1, 30);
        self.limit_gb = self.limit_gb.clamp(5, 2000);
        if !["light", "standard", "high"].contains(&self.quality.as_str()) { self.quality = "standard".into(); }
        if !["dark", "light", "system"].contains(&self.theme.as_str()) { self.theme = "dark".into(); }
        let a = self.accent.as_bytes();
        if a.len() != 7 || a[0] != b'#' || !a[1..].iter().all(u8::is_ascii_hexdigit) { self.accent = "#5865f2".into(); }
        if !self.folder.is_absolute() { self.folder = default_folder(); }
        self.hotkey.truncate(crate::keys::MOST);
        self.hotkey.dedup();
        if self.hotkey.is_empty() { self.hotkey = crate::keys::DEFAULT.to_vec(); }
        self.game = self.game.trim().chars().take(120).collect();
        self
    }
    /// Picture height, and video bits per second.
    pub fn video(&self) -> (u32, u64) {
        match self.quality.as_str() { "light" => (720, 5_000_000), "high" => (1440, 20_000_000), _ => (1080, 10_000_000) }
    }
}

fn home() -> PathBuf {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_else(env::temp_dir)
}
fn default_folder() -> PathBuf {
    home().join(if cfg!(target_os = "macos") { "Movies" } else { "Videos" }).join("Misfit Replay")
}
/// Settings and the rolling recording live here, away from the finished clips.
pub fn data() -> PathBuf {
    if let Some(dir) = env::var_os("MISFIT_REPLAY_DATA") { return dir.into(); }
    if cfg!(windows) { return env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(home).join("Misfit Replay"); }
    if cfg!(target_os = "macos") { return home().join("Library/Application Support/Misfit Replay"); }
    env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".local/share")).join("misfit-replay")
}
pub fn buffer() -> PathBuf { data().join("buffer") }

pub fn load() -> Settings {
    fs::read(data().join("settings.json")).ok().and_then(|b| serde_json::from_slice::<Settings>(&b).ok()).unwrap_or_default().tidy()
}
pub fn save(settings: &Settings) -> io::Result<()> { write(&data().join("settings.json"), &serde_json::to_vec_pretty(settings)?) }

/// Write beside the old file and swap, so that a crash never leaves half a file.
pub fn write(path: &std::path::Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() { fs::create_dir_all(dir)?; }
    let temporary = path.with_extension("new");
    fs::write(&temporary, bytes)?;
    fs::rename(temporary, path)
}
pub fn random(length: usize, alphabet: &[u8]) -> String {
    let mut out = String::new();
    while out.len() < length {
        let mut b = [0u8; 64];
        getrandom::getrandom(&mut b).expect("random numbers");
        // Skip the uneven tail, so that every character is equally likely.
        let even = 256 - 256 % alphabet.len();
        out.extend(b.iter().filter(|&&n| (n as usize) < even).map(|&n| alphabet[n as usize % alphabet.len()] as char).take(length - out.len()));
    }
    out
}
pub fn device_key() -> io::Result<String> {
    let path = data().join("device.key");
    if let Ok(key) = fs::read_to_string(&path) {
        if key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) { return Ok(key); }
    }
    let key = random(64, b"0123456789abcdef");
    write(&path, key.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(key)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_from_a_file_are_kept_within_limits() {
        let s: Settings = serde_json::from_str(r#"{"minutes":900,"limitGb":0,"quality":"8k","accent":"red;","folder":"relative","theme":"pink","unknown":1}"#).unwrap();
        let s = s.tidy();
        assert_eq!((s.minutes, s.limit_gb, s.quality.as_str(), s.accent.as_str()), (30, 5, "standard", "#5865f2"));
        assert!(s.folder.is_absolute() && s.share);
        assert_eq!((s.theme.as_str(), Settings::default().theme.as_str()), ("dark", "dark"));
    }
    #[test]
    fn random_text_uses_only_the_alphabet() {
        let a = random(22, b"abc");
        assert!(a.len() == 22 && a.bytes().all(|b| b"abc".contains(&b)));
        assert_ne!(random(22, b"0123456789abcdef"), random(22, b"0123456789abcdef"));
    }
}
