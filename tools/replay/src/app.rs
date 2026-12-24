//! The part that runs without a window: recording, clips, storage and links.
use crate::{capture::{self, Kind, Recording}, config::{self, Settings}, game, media, update::{self, Release}, share::{self, Failed, Site}};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering}, Arc, Condvar, Mutex}, thread, time::{Duration, Instant, SystemTime}};

#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Clip {
    pub id: String, pub path: PathBuf, pub title: String, pub created: u64, pub seconds: f64, pub bytes: u64, pub width: u32, pub height: u32,
    pub keep: bool, pub url: String, pub preview_bytes: u64, pub preview_seconds: f64, pub hosted: bool,
    pub asked: bool, // a full copy was uploaded for Video Review at some time
}
#[derive(Clone, Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub game: bool, pub recording: bool, pub encoder: String, pub buffered: f64, pub error: String, pub saving: bool,
    pub connected: Option<bool>, pub name: String, pub code: String, pub message: String, pub message_at: u64, pub link: String,
    pub uploads: Value, pub newest: Option<Release>, pub updating: Option<u32>,
}
/// What the window does when something happens. The headless mode prints instead.
pub trait Outside: Send + Sync {
    fn copy(&self, text: &str);
    fn open(&self, target: &str);
    fn notify(&self, message: &str);
    fn changed(&self) {}
    fn close(&self);
}
pub struct App {
    pub settings: Mutex<Settings>, pub status: Mutex<Status>, pub clips: Mutex<Vec<Clip>>, pub site: Site, pub outside: Box<dyn Outside>,
    recorder: Mutex<Option<Recording>>, saving: AtomicBool, pub quit: AtomicBool, uploads: (Mutex<bool>, Condvar), last_kind: Mutex<Option<Kind>>, last_size: Mutex<(u32, u32)>, look: AtomicBool,
}
pub fn now() -> u64 { SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }
fn previews() -> PathBuf { config::data().join("previews") }
fn preview_path(id: &str) -> PathBuf { previews().join(format!("{id}.mp4")) }

impl App {
    pub fn new(outside: Box<dyn Outside>) -> std::io::Result<Arc<App>> {
        fs::create_dir_all(config::buffer())?;
        fs::create_dir_all(previews())?;
        let clips: Vec<Clip> = fs::read(config::data().join("clips.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Ok(Arc::new(App {
            settings: Mutex::new(config::load()), status: Mutex::default(), clips: Mutex::new(clips), site: Site::new(config::device_key()?), outside,
            recorder: Mutex::new(None), saving: AtomicBool::new(false), quit: AtomicBool::new(false), uploads: (Mutex::new(true), Condvar::new()), last_kind: Mutex::new(None), last_size: Mutex::new((1920, 1080)), look: AtomicBool::new(false),
        }))
    }
    pub fn start(self: &Arc<Self>) {
        update::tidy();
        // The last recording of a run that crashed is still useful for a few minutes, so it is left for prune().
        let a = self.clone(); thread::spawn(move || a.record());
        let a = self.clone(); thread::spawn(move || a.upload());
        let a = self.clone(); thread::spawn(move || a.online());
        share::serve(self.clone());
        let (a, b, c) = (self.clone(), self.clone(), self.clone());
        crate::keys::watch(move || a.settings.lock().unwrap().hotkey.clone(), move || b.clip(), move |keys| {
            let mut s = c.settings.lock().unwrap().clone();
            s.hotkey = keys;
            let _ = c.change(s);
        });
    }
    pub fn change(&self, new: Settings) -> Result<(), String> {
        let new = new.tidy();
        config::save(&new).map_err(|e| e.to_string())?;
        let share_now = { let mut s = self.settings.lock().unwrap(); let turned_on = new.share && !s.share; *s = new; turned_on };
        if share_now { self.wake_uploads(); }
        self.trim();
        self.outside.changed();
        Ok(())
    }
    fn say(&self, message: &str, link: &str) {
        { let mut s = self.status.lock().unwrap(); s.message = message.into(); s.message_at = now(); s.link = link.into(); }
        self.outside.notify(message);
    }

    // --- recording -----------------------------------------------------------
    fn record(self: Arc<Self>) {
        let mut options = capture::choices().into_iter().cycle();
        let mut kind = options.next();
        let (mut failures, mut wait_until, mut used) = (0u32, Instant::now(), None::<(String, u32, u32)>);
        if kind.is_none() { self.status.lock().unwrap().error = "missing-recorder".into(); }
        while !self.quit.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(500));
            let settings = self.settings.lock().unwrap().clone();
            let window = game::find(&settings.game);
            share::PLAYING.store(window.is_some(), Ordering::Relaxed);
            let mut recorder = self.recorder.lock().unwrap();
            let wanted = (settings.quality.clone(), if matches!(kind, Some(Kind::Gsr)) { settings.minutes } else { 0 }, 0);
            let mut stop = settings.paused;
            if let Some(r) = recorder.as_mut() {
                let healthy = r.healthy();
                if healthy { failures = 0; }
                // Minimised games have no picture, but their window comes back. Keep the recorder unless it ends by itself.
                stop |= window.as_ref().is_some_and(|w| w.id != r.window.id || cfg!(not(any(windows, target_os = "macos"))) && (w.width, w.height) != (r.window.width, r.window.height));
                stop |= used.as_ref() != Some(&wanted);
                stop |= window.is_none() && r.started.elapsed() > Duration::from_secs(5) && self.gone();
                let stuck = !healthy && r.started.elapsed() > Duration::from_secs(20);
                if !r.running() || stuck {
                    let words = r.last_words();
                    if !healthy {
                        // This encoder does not work here: try the next one.
                        failures += 1;
                        kind = options.next();
                        self.status.lock().unwrap().error = if words.is_empty() { "recorder".into() } else { words };
                        let all = capture::choices().len() as u32;
                        wait_until = Instant::now() + Duration::from_secs(if failures.is_multiple_of(all.max(1)) { 30 } else { 0 });
                    }
                    stop = true;
                } else if healthy {
                    let mut s = self.status.lock().unwrap();
                    s.error.clear();
                    s.encoder = match r.kind { Kind::Ffmpeg(n) => n.into(), Kind::Gsr => "gpu-screen-recorder".into(), Kind::Mac => "VideoToolbox".into() };
                    *self.last_kind.lock().unwrap() = Some(r.kind);
                }
            }
            if stop { if let Some(r) = recorder.take() { r.stop(); } }
            if recorder.is_none() && !settings.paused && Instant::now() >= wait_until {
                if let (Some(window), Some(k)) = (&window, kind) {
                    match Recording::start(k, window.clone(), &settings) {
                        Ok(r) => { *self.last_size.lock().unwrap() = (r.width, r.height); *recorder = Some(r); used = Some(wanted); }
                        Err(e) => { self.status.lock().unwrap().error = e; kind = options.next(); wait_until = Instant::now() + Duration::from_secs(5); }
                    }
                }
            }
            let session = recorder.as_ref().map(|r| r.session.clone());
            let started = recorder.as_ref().filter(|r| r.kind == Kind::Gsr).map(|r| r.started.elapsed().as_secs_f64());
            drop(recorder);
            capture::prune(settings.minutes, session.as_deref());
            let buffered = started.unwrap_or_else(|| capture::length(&capture::history()));
            let mut s = self.status.lock().unwrap();
            s.game = window.is_some();
            s.recording = session.is_some();
            s.buffered = buffered.min(settings.minutes as f64 * 60.0);
        }
        if let Some(r) = self.recorder.lock().unwrap().take() { r.stop(); }
    }
    pub fn stop_recorder(&self) { if let Some(r) = self.recorder.lock().unwrap().take() { r.stop(); } }
    /// The window is hidden for a moment while it loads or changes size, so ask again before stopping.
    fn gone(&self) -> bool {
        let extra = self.settings.lock().unwrap().game.clone();
        for _ in 0..4 { thread::sleep(Duration::from_millis(500)); if game::find(&extra).is_some() { return false; } }
        // A minimised game still runs; the recorder ends by itself when the window closes.
        cfg!(not(windows)) || !game::running(&extra)
    }

    // --- clips ---------------------------------------------------------------
    pub fn clip(self: &Arc<Self>) {
        if self.saving.swap(true, Ordering::SeqCst) { return; }
        self.status.lock().unwrap().saving = true;
        let app = self.clone();
        thread::spawn(move || {
            let result = app.save();
            app.saving.store(false, Ordering::SeqCst);
            app.status.lock().unwrap().saving = false;
            if let Err(e) = result { app.say(if e.is_empty() { "nothing" } else { &e }, ""); }
        });
    }
    fn save(&self) -> Result<(), String> {
        let settings = self.settings.lock().unwrap().clone();
        let seconds = settings.minutes as f64 * 60.0;
        self.outside.notify("saving");
        fs::create_dir_all(&settings.folder).map_err(|e| format!("The clip folder cannot be used: {e}"))?;
        let stamp = chrono::Local::now();
        let path = free(&settings.folder, &format!("World of Sea Battle {}", stamp.format("%Y-%m-%d %H.%M.%S")));
        let part = path.with_extension("part.mp4");
        let size;
        let length;
        let replay = { let r = self.recorder.lock().unwrap(); r.as_ref().filter(|r| r.kind == Kind::Gsr).map(|r| (r.width, r.height, r.started.elapsed().as_secs_f64())) };
        if let Some((_w, _h, _age)) = replay {
            #[cfg(target_os = "linux")]
            {
                let saved = { let r = self.recorder.lock().unwrap(); r.as_ref().ok_or(String::new())?.save_replay()? };
                move_file(&saved, &part).map_err(|e| e.to_string())?;
            }
            (size, length) = ((_w, _h), _age.min(seconds));
        } else {
            // The moment just before the key press is still being written. Wait for that piece to be finished.
            let live = self.recorder.lock().unwrap().as_ref().map(|r| r.session.clone());
            let mark = |s: &str| capture::pieces(s).last().map_or(0.0, |p| p.end);
            if let Some(s) = &live {
                let (before, from) = (mark(s), Instant::now());
                while mark(s) <= before && from.elapsed() < Duration::from_secs(9) && self.recorder.lock().unwrap().is_some() { thread::sleep(Duration::from_millis(100)); }
            }
            let all = capture::history();
            if all.is_empty() { return Err(String::new()); }
            let pieces = capture::last(&all, seconds);
            media::join(pieces, &part).inspect_err(|_| { let _ = fs::remove_file(&part); })?;
            length = capture::length(pieces);
            size = *self.last_size.lock().unwrap();
        }
        fs::rename(&part, &path).map_err(|e| e.to_string())?;
        let bytes = path.metadata().map_err(|e| e.to_string())?.len();
        let id = config::random(22, b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789");
        let clip = Clip { id: id.clone(), path, title: format!("World of Sea Battle, {}", stamp.format("%-d %b %Y %H:%M")), created: now(), seconds: length, bytes, width: size.0, height: size.1, ..Clip::default() };
        self.clips.lock().unwrap().insert(0, clip.clone());
        self.store();
        self.trim();
        if settings.share && self.status.lock().unwrap().connected == Some(true) {
            match self.site.publish(share::details(&clip, &settings.accent, settings.post)) {
                Ok(url) => { self.edit(&id, |c| c.url = url.clone()); self.outside.copy(&url); self.say("link", &url); }
                Err(e) => { if matches!(e, Failed::NotConnected) { self.disconnected(); } self.say("saved", ""); }
            }
        } else { self.say("saved", ""); }
        self.wake_uploads();
        Ok(())
    }
    pub fn edit(&self, id: &str, change: impl FnOnce(&mut Clip)) -> Option<Clip> {
        let clip = { let mut all = self.clips.lock().unwrap(); let c = all.iter_mut().find(|c| c.id == id)?; change(c); c.clone() };
        self.store();
        Some(clip)
    }
    fn store(&self) {
        let all = self.clips.lock().unwrap();
        let _ = config::write(&config::data().join("clips.json"), &serde_json::to_vec_pretty(&*all).unwrap_or_default());
    }
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let Some(clip) = self.clips.lock().unwrap().iter().find(|c| c.id == id).cloned() else { return Ok(()) };
        match fs::remove_file(&clip.path) { Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()), _ => {} }
        let _ = fs::remove_file(preview_path(id));
        self.clips.lock().unwrap().retain(|c| c.id != id);
        self.store();
        if !clip.url.is_empty() { let _ = self.site.remove(id); }
        Ok(())
    }
    /// Space used by the clips, their previews and the rolling recording.
    pub fn used(&self) -> u64 {
        let clips: u64 = self.clips.lock().unwrap().iter().map(|c| c.bytes + c.preview_bytes).sum();
        let s = self.settings.lock().unwrap();
        clips + (s.video().1 + 160_000) / 8 * s.minutes as u64 * 60
    }
    /// Deletes the oldest clips when they pass the limit. Kept clips and the newest one are never deleted.
    pub fn trim(&self) {
        // Clips that the player moved or deleted in the file manager leave the list, unless the whole drive is away.
        let gone: Vec<String> = self.clips.lock().unwrap().iter().filter(|c| !c.path.exists() && c.path.parent().is_some_and(Path::exists)).map(|c| c.id.clone()).collect();
        for id in gone { let _ = self.delete(&id); }
        let limit = self.settings.lock().unwrap().limit_gb as u64 * 1_000_000_000;
        while self.used() > limit {
            let oldest = self.clips.lock().unwrap().iter().enumerate().rev().find(|(i, c)| *i > 0 && !c.keep).map(|(_, c)| c.id.clone());
            let Some(id) = oldest else { return };
            if self.delete(&id).is_err() { return; }
        }
    }

    // --- links ---------------------------------------------------------------
    pub fn wants_viewers(&self) -> bool {
        self.settings.lock().unwrap().share && self.status.lock().unwrap().connected == Some(true) && self.clips.lock().unwrap().iter().any(|c| !c.url.is_empty())
    }
    pub fn shared_file(&self, id: &str, preview: bool) -> Option<PathBuf> {
        let c = self.clips.lock().unwrap().iter().find(|c| c.id == id && !c.url.is_empty())?.clone();
        Some(if preview { preview_path(id) } else { c.path })
    }
    pub fn disconnected(&self) { self.status.lock().unwrap().connected = Some(false); }
    fn wake_uploads(&self) { *self.uploads.0.lock().unwrap() = true; self.uploads.1.notify_all(); }
    /// Prepares previews and hosts them, one clip at a time.
    fn upload(self: Arc<Self>) {
        loop {
            {
                let (lock, bell) = &self.uploads;
                let mut wake = lock.lock().unwrap();
                while !*wake { let (w, t) = bell.wait_timeout(wake, Duration::from_secs(120)).unwrap(); wake = w; if t.timed_out() { break; } }
                *wake = false;
            }
            if !self.settings.lock().unwrap().share || self.status.lock().unwrap().connected != Some(true) { continue; }
            let waiting: Vec<Clip> = self.clips.lock().unwrap().iter().filter(|c| !c.hosted && now().saturating_sub(c.created) < 7 * 86_400_000).cloned().collect();
            for clip in waiting { let _ = self.host(clip); }
        }
    }
    fn host(&self, mut clip: Clip) -> Result<(), String> {
        let (accent, post) = { let s = self.settings.lock().unwrap(); (s.accent.clone(), s.post) };
        let publish = |c: &Clip| self.site.publish(share::details(c, &accent, post)).map_err(|e| e.to_string());
        if clip.url.is_empty() {
            let url = publish(&clip)?;
            clip = self.edit(&clip.id, |c| c.url = url).ok_or("deleted")?;
        }
        let picture = previews().join(format!("{}.jpg", clip.id));
        // Close to the end, because that is the moment somebody wanted to keep.
        if media::picture(&clip.path, &picture, (clip.seconds - 6.0).max(0.0)).is_ok() { let _ = self.site.picture(&clip.id, &picture); }
        let _ = fs::remove_file(&picture);
        let path = preview_path(&clip.id);
        if clip.preview_bytes == 0 || !path.exists() {
            let part = path.with_extension("part.mp4");
            let kind = *self.last_kind.lock().unwrap(); // a separate line, or the lock is held until the video is ready
            let seconds = media::preview(&clip.path, &part, clip.seconds, kind)?;
            fs::rename(&part, &path).map_err(|e| e.to_string())?;
            let bytes = path.metadata().map_err(|e| e.to_string())?.len();
            clip = self.edit(&clip.id, |c| { c.preview_bytes = bytes; c.preview_seconds = seconds; }).ok_or("deleted")?;
        }
        publish(&clip)?; // from now on Discord can play it, straight from this PC
        self.site.preview(&clip.id, &path).map_err(|e| e.to_string())?;
        self.edit(&clip.id, |c| c.hosted = true);
        Ok(())
    }
    /// Checks the connection now and then, and looks for a new version.
    fn online(self: Arc<Self>) {
        let mut checked: Option<Instant> = None;
        loop {
            let before = self.status.lock().unwrap().connected;
            let pairing = !self.status.lock().unwrap().code.is_empty();
            match self.site.owner() {
                Ok(name) => {
                    let mut s = self.status.lock().unwrap();
                    s.connected = Some(name.is_some());
                    if let Some((name, uploads)) = name { s.name = name; s.uploads = uploads; s.code.clear(); }
                    let joined = s.connected == Some(true) && before != Some(true);
                    drop(s);
                    if joined { self.wake_uploads(); if pairing { self.say("connected", ""); } }
                }
                Err(_) if before.is_none() => self.status.lock().unwrap().connected = None,
                Err(_) => {}
            }
            if checked.is_none_or(|t| t.elapsed() > Duration::from_secs(6 * 3600)) {
                if let Ok(newest) = update::find() {
                    checked = Some(Instant::now());
                    let known = std::mem::replace(&mut self.status.lock().unwrap().newest, newest.clone());
                    if newest.is_some() && newest != known { self.outside.notify("update"); }
                }
            }
            // Often while something is changing, otherwise every minute.
            for _ in 0..20 {
                let s = self.status.lock().unwrap();
                let uploading = s.uploads.as_array().is_some_and(|u| u.iter().any(|u| u["waiting"] == true));
                let (pairing, known) = (!s.code.is_empty() || uploading || self.look.swap(false, Ordering::Relaxed), s.connected.is_some());
                drop(s);
                thread::sleep(Duration::from_secs(3));
                if pairing || !known { break; }
            }
        }
    }
    /// Downloads and checks the new version while recording goes on, then changes over.
    pub fn update(&self) -> Result<(), String> {
        let release = {
            let mut s = self.status.lock().unwrap();
            if s.updating.is_some() { return Ok(()); }
            let Some(r) = s.newest.clone() else { return Ok(()) };
            s.updating = Some(0);
            r
        };
        let result = update::download(&release, |n| self.status.lock().unwrap().updating = Some(n)).and_then(|path| {
            while self.saving.load(Ordering::SeqCst) { thread::sleep(Duration::from_millis(200)); } // never cut a clip short
            update::install(&path)
        });
        self.status.lock().unwrap().updating = None;
        result?;
        self.outside.close();
        Ok(())
    }
    /// Opens the clip in Video Review, or only sends the copy again after the site has deleted it.
    pub fn review(&self, clip: &Clip, open: bool) -> Result<(), String> {
        if open { self.outside.open(&format!("{}/dashboard/battle-review?clip={}", share::site(), clip.id)); } else { self.site.upload(&clip.id).map_err(|e| e.to_string())?; }
        self.edit(&clip.id, |c| c.asked = true);
        self.look.store(true, Ordering::Relaxed);
        Ok(())
    }
    pub fn connect(&self) -> Result<(), String> {
        let v = self.site.pair().map_err(|e| e.to_string())?;
        let mut s = self.status.lock().unwrap();
        if v["connected"] == true { s.connected = Some(true); return Ok(()); }
        s.code = v["code"].as_str().unwrap_or("").into();
        drop(s);
        // The address comes from the site, but only its own pages are opened.
        if let Some(url) = v["url"].as_str().filter(|u| u.starts_with(&format!("{}/", share::site())) || std::env::var_os("MISFIT_REPLAY_SITE").is_some()) { self.outside.open(url); }
        Ok(())
    }
    pub fn view(&self) -> Value {
        let settings = self.settings.lock().unwrap().clone();
        let learning = crate::keys::LEARNING.load(Ordering::Relaxed);
        let seen = crate::keys::SEEN.lock().unwrap().clone();
        json!({ "status": *self.status.lock().unwrap(), "clips": *self.clips.lock().unwrap(), "keys": crate::keys::names(&settings.hotkey),
            "learning": learning, "seen": crate::keys::names(&seen), "used": self.used(), "settings": settings, "version": env!("CARGO_PKG_VERSION"),
            "system": std::env::consts::OS, "wayland": std::env::var_os("WAYLAND_DISPLAY").is_some(), "now": now() })
    }
}
fn free(folder: &Path, name: &str) -> PathBuf {
    (1..).map(|n| folder.join(if n == 1 { format!("{name}.mp4") } else { format!("{name} ({n}).mp4") })).find(|p| !p.exists()).unwrap()
}
/// Also works when the clip folder is on another drive.
#[allow(dead_code)]
fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::rename(from, to).is_ok() { return Ok(()); }
    fs::copy(from, to)?;
    fs::remove_file(from)
}
