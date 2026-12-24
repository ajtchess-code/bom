//! Talks to the dashboard: connects this PC, publishes links, and sends the pieces
//! of a clip that somebody is watching. The clip itself stays on this PC.
use crate::app::App;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fs::File, io::{self, Read, Seek, SeekFrom}, path::Path, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread, time::{Duration, Instant}};

pub fn site() -> String { std::env::var("MISFIT_REPLAY_SITE").unwrap_or_else(|_| "https://dashboard.bandofmisfits.org".into()) }
/// About 10 Mbit/s for everything together while the game runs, so that a viewer never causes lag in a battle.
const GENTLE: f64 = 1_250_000.0;
pub static PLAYING: AtomicBool = AtomicBool::new(false);
static NEXT: Mutex<Option<Instant>> = Mutex::new(None);

struct Slow<R>(R);
impl<R: Read> Read for Slow<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let most = buffer.len().min(32768);
        let n = self.0.read(&mut buffer[..most])?;
        if PLAYING.load(Ordering::Relaxed) && n > 0 {
            let wait = {
                let mut next = NEXT.lock().unwrap();
                let now = Instant::now();
                let from = next.filter(|t| *t > now).unwrap_or(now);
                *next = Some(from + Duration::from_secs_f64(n as f64 / GENTLE));
                from - now
            };
            thread::sleep(wait);
        }
        Ok(n)
    }
}

#[derive(Debug)]
pub enum Failed { NotConnected, Status(u16, String), Network(String) }
impl std::fmt::Display for Failed {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Failed::NotConnected => write!(f, "Not connected"),
            Failed::Status(n, text) => write!(f, "{}", if text.is_empty() { format!("The website answered {n}.") } else { text.clone() }),
            Failed::Network(why) => write!(f, "The website could not be reached: {why}"),
        }
    }
}
pub struct Site { agent: ureq::Agent, key: String }
impl Site {
    pub fn new(key: String) -> Site {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(10)).timeout_read(Duration::from_secs(40))
            .timeout_write(Duration::from_secs(40)).user_agent(concat!("MisfitReplay/", env!("CARGO_PKG_VERSION"))).build();
        Site { agent, key }
    }
    fn send(&self, action: &str, headers: &[(&str, String)], length: u64, body: impl Read) -> Result<ureq::Response, Failed> {
        let mut r = self.agent.post(&format!("{}/api/replay/{action}", site())).set("x-replay-key", &self.key).set("Content-Length", &length.to_string());
        for (name, value) in headers { r = r.set(name, value); }
        match r.send(body) {
            Ok(r) => Ok(r),
            Err(ureq::Error::Status(401, _)) => Err(Failed::NotConnected),
            Err(ureq::Error::Status(n, r)) => Err(Failed::Status(n, r.into_json::<Value>().ok().and_then(|v| v["error"].as_str().map(String::from)).unwrap_or_default())),
            Err(e) => Err(Failed::Network(e.to_string())),
        }
    }
    fn text(&self, action: &str, headers: &[(&str, String)], body: &str) -> Result<ureq::Response, Failed> { self.send(action, headers, body.len() as u64, body.as_bytes()) }
    /// Who this PC belongs to, if anyone, and which clips the site holds a full copy of.
    pub fn owner(&self) -> Result<Option<(String, Value)>, Failed> {
        let mut v: Value = self.text("pair", &[], "check")?.into_json().map_err(|e| Failed::Network(e.to_string()))?;
        Ok(v["connected"].as_bool().unwrap_or(false).then(|| (v["name"].as_str().unwrap_or("").to_string(), v["uploads"].take())))
    }
    /// Asks the site to fetch a full copy, which it keeps for 48 hours.
    pub fn upload(&self, id: &str) -> Result<(), Failed> { self.text("upload", &[("x-replay-id", id.into())], "x").map(|_| ()) }
    pub fn pair(&self) -> Result<Value, Failed> { self.text("pair", &[], "new")?.into_json().map_err(|e| Failed::Network(e.to_string())) }
    pub fn publish(&self, clip: Value) -> Result<String, Failed> {
        let v: Value = self.text("clip", &[], &clip.to_string())?.into_json().map_err(|e| Failed::Network(e.to_string()))?;
        v["url"].as_str().map(String::from).ok_or(Failed::Network("no link".into()))
    }
    pub fn picture(&self, id: &str, path: &Path) -> Result<(), Failed> {
        let bytes = std::fs::read(path).map_err(|e| Failed::Network(e.to_string()))?;
        self.send("thumb", &[("x-replay-id", id.into())], bytes.len() as u64, &bytes[..]).map(|_| ())
    }
    /// Uploads the short preview in pieces, and carries on where it stopped after a lost connection.
    pub fn preview(&self, id: &str, path: &Path) -> Result<(), Failed> {
        let io = |e: io::Error| Failed::Network(e.to_string());
        let total = path.metadata().map_err(io)?.len();
        let (mut at, mut tries) = (0u64, 0);
        while at < total {
            let mut file = File::open(path).map_err(io)?;
            file.seek(SeekFrom::Start(at)).map_err(io)?;
            let length = (total - at).min(3 << 20);
            let headers = [("x-replay-id", id.to_string()), ("x-replay-offset", at.to_string()), ("x-replay-total", total.to_string())];
            match self.send("preview", &headers, length, Slow(file.take(length))) {
                Ok(_) => { at += length; tries = 0; }
                Err(Failed::NotConnected) => return Err(Failed::NotConnected),
                Err(Failed::Status(n, t)) if n != 409 && n < 500 => return Err(Failed::Status(n, t)),
                Err(e) => {
                    tries += 1;
                    if tries > 6 { return Err(e); }
                    thread::sleep(Duration::from_secs(1 << tries.min(5)));
                    at = 0; // the site keeps no half uploads for certain, so begin again
                }
            }
        }
        Ok(())
    }
    pub fn remove(&self, id: &str) -> Result<(), Failed> { self.text("remove", &[("x-replay-id", id.into())], "x").map(|_| ()) }
}

#[derive(Deserialize)]
struct Job { id: String, clip: String, kind: String, start: u64, length: u64 }

/// Several of these wait for viewers at once, so that a player can jump around in a clip.
pub fn serve(app: Arc<App>) {
    for _ in 0..3 {
        let app = app.clone();
        thread::spawn(move || loop {
            if !app.wants_viewers() { thread::sleep(Duration::from_secs(1)); continue; }
            let job = match app.site.text("agent", &[], "x") {
                Ok(r) if r.status() == 200 => r.into_json::<Job>().ok(),
                Ok(_) => None,
                Err(Failed::NotConnected) => { app.disconnected(); None }
                Err(_) => { thread::sleep(Duration::from_secs(5)); None }
            };
            if let Some(job) = job { let _ = answer(&app, job); }
        });
    }
}
fn answer(app: &App, job: Job) -> Result<(), Failed> {
    let headers = [("x-replay-job", job.id.clone())];
    let open = || -> io::Result<(File, u64)> {
        let path = app.shared_file(&job.clip, job.kind == "preview").ok_or(io::ErrorKind::NotFound)?;
        let mut file = File::open(path)?;
        let size = file.metadata()?.len();
        file.seek(SeekFrom::Start(job.start.min(size)))?;
        Ok((file, job.length.min(4 << 20).min(size.saturating_sub(job.start))))
    };
    // An empty answer tells the site at once that this piece is not available.
    match open() {
        Ok((file, length)) if length > 0 => app.site.send("data", &headers, length, Slow(file.take(length))),
        _ => app.site.send("data", &headers, 0, io::empty()),
    }.map(|_| ())
}
pub fn details(c: &crate::app::Clip, accent: &str, post: bool) -> Value {
    json!({ "id": c.id, "title": c.title, "seconds": c.seconds.round(), "bytes": c.bytes, "width": c.width, "height": c.height, "accent": accent, "post": post,
        "previewBytes": c.preview_bytes, "previewSeconds": c.preview_seconds.round() })
}
