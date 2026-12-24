//! Runs the recorder for each system and keeps only the last minutes on disk.
//!
//! Windows: FFmpeg captures the game window on the graphics card and hands frames
//! straight to its encoder (NVENC, AMF or Quick Sync). Linux: gpu-screen-recorder,
//! or FFmpeg on X11 when it is missing. macOS: a small ScreenCaptureKit helper.
use crate::{config::{self, Settings}, game::Window};
use std::{env, fs, io::{BufRead, BufReader}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{Arc, Mutex}, time::{Duration, Instant, SystemTime}};

pub const PIECE: f64 = 4.0; // seconds in each file of the rolling recording
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { Ffmpeg(&'static str), #[allow(dead_code)] Gsr, #[allow(dead_code)] Mac }

pub struct Recording {
    pub kind: Kind, pub session: String, pub window: Window, pub started: Instant, pub width: u32, pub height: u32,
    child: Child, log: Arc<Mutex<Vec<String>>>, saved: Arc<Mutex<Vec<PathBuf>>>,
    #[cfg(windows)] _audio: Option<crate::audio::Loopback>,
}

/// A program shipped beside this one, or the system's own copy.
pub fn tool(name: &str) -> PathBuf {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.into() };
    if let Some(dir) = env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        // Not the folder of the app itself on Linux: that is /usr/bin, with the system's older FFmpeg in it.
        for candidate in [dir.join("../lib/Misfit Replay").join(&file), dir.join("../Resources").join(&file), dir.join(&file)] {
            if candidate.is_file() { return candidate; }
        }
    }
    // This app runs as administrator on Windows, so it never looks for programs anywhere else there.
    if cfg!(windows) { env::current_exe().unwrap_or_default().with_file_name(file) } else { file.into() }
}
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    #[cfg(target_os = "linux")]
    c.env_remove("LD_LIBRARY_PATH"); // set by AppImage for this app only
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    c
}
#[cfg(target_os = "linux")]
fn has(program: &str) -> bool {
    env::var_os("PATH").is_some_and(|p| env::split_paths(&p).any(|d| d.join(program).is_file()))
}

/// Ways to record on this system, best first.
pub fn choices() -> Vec<Kind> {
    #[cfg(target_os = "macos")]
    { vec![Kind::Mac] }
    #[cfg(windows)]
    { ["h264_nvenc", "h264_amf", "h264_qsv", "h264_mf", "libopenh264"].map(Kind::Ffmpeg).to_vec() }
    #[cfg(target_os = "linux")]
    {
        let mut all = Vec::new();
        if has("gpu-screen-recorder") { all.push(Kind::Gsr); }
        // FFmpeg can only see X11 windows.
        if env::var_os("WAYLAND_DISPLAY").is_none() { all.extend(["h264_nvenc", "h264_vaapi", "libx264", "libopenh264"].map(Kind::Ffmpeg)); }
        all
    }
}

/// Even dimensions, no taller than the chosen quality, in the shape of the window.
pub fn size(window: &Window, tallest: u32) -> (u32, u32) {
    let h = window.height.min(tallest).max(2);
    let w = (window.width as u64 * h as u64 / window.height.max(1) as u64) as u32;
    ((w.clamp(2, 7680) / 2) * 2, (h / 2) * 2)
}
fn test_capture() -> bool { env::var_os("MISFIT_REPLAY_TEST_CAPTURE").is_some() }
fn encoder(name: &str, bitrate: u64) -> Vec<String> {
    let (b, max, buffer) = (bitrate.to_string(), (bitrate * 3 / 2).to_string(), (bitrate * 2).to_string());
    let extra: &[&str] = match name {
        "h264_nvenc" => &["-preset", "p4", "-rc", "vbr", "-bf", "0"],
        "h264_amf" => &["-usage", "transcoding", "-quality", "balanced", "-rc", "vbr_peak"],
        "h264_qsv" => &["-preset", "faster"],
        "h264_mf" => &["-hw_encoding", "1"],
        "libx264" => &["-preset", "veryfast", "-pix_fmt", "yuv420p"],
        _ => &[],
    };
    let mut args: Vec<String> = ["-c:v", name].into_iter().chain(extra.iter().copied()).map(Into::into).collect();
    args.extend(["-b:v".into(), b, "-maxrate".into(), max, "-bufsize".into(), buffer, "-g".into(), "120".into()]);
    args
}
fn arguments(name: &'static str, window: &Window, (w, h): (u32, u32), bitrate: u64, rate: u32, session: &str, start: f64) -> Vec<String> {
    let mut a: Vec<String> = ["-hide_banner", "-loglevel", "warning", "-y"].map(String::from).to_vec();
    if cfg!(windows) {
        // Desktop sound arrives on standard input. See audio.rs.
        a.extend(["-thread_queue_size", "1024", "-f", "s16le", "-ar"].map(String::from));
        a.extend([rate.to_string(), "-ac".into(), "2".into(), "-i".into(), "pipe:0".into()]);
        // The capture counts from its first frame. Count from the start of the sound instead.
        let clock = format!("setpts='if(eq(N,0),st(0,RTCTIME),0)*0+PTS+(ld(0)/1000000-{start:.6})/TB'");
        // The three hardware encoders read the captured picture where it is. Others need a copy.
        let copy = if name == "h264_nvenc" || name == "h264_amf" { "" } else { ",hwdownload,format=bgra,format=nv12" };
        if test_capture() {
            // Build machines have no graphics card, which the real capture needs.
            a.extend(["-f", "gdigrab", "-framerate", "60", "-i"].map(String::from));
            a.extend([format!("hwnd={}", window.id), "-filter_complex".into(), format!("[1:v]scale={w}:{h},{clock},format=nv12[v]")]);
        } else { a.extend(["-filter_complex".into(), format!("gfxcapture=hwnd={}:max_framerate=60:width={w}:height={h}:resize_mode=scale_aspect,{clock}{copy}[v]", window.id)]); }
        a.extend(["-map", "[v]", "-map", "0:a"].map(String::from));
    } else {
        let mut before: Vec<String> = Vec::new();
        let filter = if name == "h264_vaapi" {
            before = ["-vaapi_device", "/dev/dri/renderD128"].map(String::from).to_vec();
            format!("scale={w}:{h},format=nv12,hwupload")
        } else { format!("scale={w}:{h},format=yuv420p") };
        a.extend(before);
        a.extend(["-thread_queue_size", "512", "-f", "x11grab", "-framerate", "60", "-window_id"].map(String::from));
        a.extend([window.id.to_string(), "-i".into(), env::var("DISPLAY").unwrap_or(":0".into())]);
        a.extend(["-thread_queue_size", "1024", "-f", "pulse", "-i", "@DEFAULT_MONITOR@", "-vf"].map(String::from));
        a.push(filter);
    }
    a.extend(encoder(name, bitrate));
    // Frames keep their own times: a minimised game sends none, and repeating the last one would stall the recorder.
    a.extend(["-fps_mode", "vfr", "-force_key_frames"].map(String::from));
    a.push(format!("expr:if(isnan(prev_forced_t),1,gte(t,prev_forced_t+{PIECE}))"));
    a.extend(["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-f", "segment", "-segment_format", "mpegts", "-segment_time"].map(String::from));
    a.extend([PIECE.to_string(), "-segment_list_type".into(), "csv".into(), "-segment_list".into()]);
    a.push(config::buffer().join(format!("{session}.csv")).to_string_lossy().into_owned());
    a.push(config::buffer().join(format!("{session}-%06d.ts")).to_string_lossy().into_owned());
    a
}

impl Recording {
    pub fn start(kind: Kind, window: Window, settings: &Settings) -> Result<Recording, String> {
        let dir = config::buffer();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let session = format!("s{}", SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
        let (tallest, bitrate) = settings.video();
        let (w, h) = size(&window, tallest);
        #[cfg(windows)]
        let (audio, rate) = match crate::audio::Loopback::open() { Ok((a, r)) => (Some(a), r), Err(_) => (None, 48000) };
        #[cfg(not(windows))]
        let rate = 48000;
        let clock = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
        #[cfg(windows)]
        let began = Instant::now();
        let mut run = match kind {
            Kind::Ffmpeg(name) => {
                let mut c = command(tool("ffmpeg"));
                c.args(arguments(name, &window, (w, h), bitrate, rate, &session, clock));
                if cfg!(windows) { c.stdin(Stdio::piped()); }
                c
            }
            Kind::Gsr => {
                let wayland = env::var_os("WAYLAND_DISPLAY").is_some();
                let mut c = command("gpu-screen-recorder");
                c.args(["-w", &if wayland { "portal".into() } else { window.id.to_string() }, "-restore-portal-session", "yes"]);
                c.args(["-f", "60", "-c", "mp4", "-k", "h264", "-ac", "aac", "-a", "default_output", "-bm", "cbr", "-q", &(bitrate / 1000).to_string()]);
                c.args(["-r", &(settings.minutes * 60).to_string(), "-replay-storage", "disk", "-o"]).arg(&dir).stdout(Stdio::piped());
                c
            }
            Kind::Mac => {
                let mut c = command(tool("replay-capture"));
                c.args(["record", &window.id.to_string(), &w.to_string(), &h.to_string(), &bitrate.to_string(), &PIECE.to_string()]).arg(dir.join(&session));
                c.stdin(Stdio::piped()); // closing it asks the helper to finish
                c
            }
        };
        fs::write(dir.join(format!("{session}.label")), format!("{kind:?} {w}x{h} {bitrate} {rate}")).map_err(|e| e.to_string())?;
        // If this app ever crashes, the recorder must end with it instead of filling the disk.
        #[cfg(target_os = "linux")]
        unsafe {
            use std::os::unix::process::CommandExt;
            run.pre_exec(|| { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM); Ok(()) });
        }
        let mut child = run.stderr(Stdio::piped()).spawn().map_err(|e| format!("The recorder did not start: {e}"))?;
        #[cfg(windows)]
        end_together(&child);
        let (log, saved) = (Arc::new(Mutex::new(Vec::new())), Arc::new(Mutex::new(Vec::new())));
        if let Some(err) = child.stderr.take() {
            let log = log.clone();
            std::thread::spawn(move || for line in BufReader::new(err).lines().map_while(Result::ok) {
                let mut l = log.lock().unwrap();
                if l.len() > 30 { l.remove(0); }
                l.push(line);
            });
        }
        if let Some(out) = child.stdout.take() {
            let saved = saved.clone();
            // gpu-screen-recorder prints the path of every replay it saves.
            std::thread::spawn(move || for line in BufReader::new(out).lines().map_while(Result::ok) {
                let path = PathBuf::from(line.trim());
                if path.is_file() { saved.lock().unwrap().push(path); }
            });
        }
        #[cfg(windows)]
        let audio = match (audio, child.stdin.take()) {
            (Some(mut a), Some(pipe)) => { a.feed(pipe, began); Some(a) }
            (None, Some(pipe)) => { crate::audio::silence(pipe, began); None }
            _ => None,
        };
        Ok(Recording { kind, session, window, started: Instant::now(), width: w, height: h, child, log, saved, #[cfg(windows)] _audio: audio })
    }
    pub fn running(&mut self) -> bool { matches!(self.child.try_wait(), Ok(None)) }
    /// What the recorder said when it stopped, starting with the first failure: what follows it is only the result.
    pub fn last_words(&self) -> String {
        let log = self.log.lock().unwrap();
        let first = log.iter().position(|l| { let l = l.to_lowercase(); ["fail", "error", "cannot", "unable"].iter().any(|w| l.contains(w)) });
        log.iter().skip(first.unwrap_or(log.len().saturating_sub(3))).take(3).cloned().collect::<Vec<_>>().join(" · ")
    }
    /// True once real video has reached the disk.
    pub fn healthy(&self) -> bool {
        match self.kind { Kind::Gsr => self.started.elapsed() > Duration::from_secs(4), _ => !pieces(&self.session).is_empty() }
    }
    /// Asks gpu-screen-recorder for its replay file.
    #[cfg(target_os = "linux")]
    pub fn save_replay(&self) -> Result<PathBuf, String> {
        let before = self.saved.lock().unwrap().len();
        unsafe { libc::kill(self.child.id() as i32, libc::SIGUSR1); }
        for _ in 0..600 {
            std::thread::sleep(Duration::from_millis(100));
            if let Some(path) = self.saved.lock().unwrap().get(before) { return Ok(path.clone()); }
        }
        Err("gpu-screen-recorder did not save the replay.".into())
    }
    pub fn stop(mut self) {
        drop(self.child.stdin.take());
        #[cfg(unix)]
        unsafe { libc_kill(self.child.id() as i32); }
        #[cfg(windows)]
        drop(self._audio.take());
        for _ in 0..30 {
            if !self.running() { return; }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = &self.saved;
    }
}
/// Windows ends everything in this group when the app is gone, whatever the reason.
#[cfg(windows)]
fn end_together(child: &Child) {
    use std::{os::windows::io::AsRawHandle, sync::OnceLock};
    use windows_sys::Win32::System::JobObjects::*;
    static JOB: OnceLock<usize> = OnceLock::new();
    unsafe {
        let job = *JOB.get_or_init(|| {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits as *const _ as *const _, std::mem::size_of_val(&limits) as u32);
            job as usize
        });
        AssignProcessToJobObject(job as _, child.as_raw_handle() as _);
    }
}
#[cfg(unix)]
unsafe fn libc_kill(pid: i32) {
    extern "C" { fn kill(pid: i32, signal: i32) -> i32; }
    kill(pid, 2);
}

#[derive(Clone, Debug, PartialEq)]
pub struct Piece { pub path: PathBuf, pub start: f64, pub end: f64 }
/// Finished pieces of one session, oldest first, that are still on disk.
pub fn pieces(session: &str) -> Vec<Piece> {
    let dir = config::buffer();
    let list = fs::read_to_string(dir.join(format!("{session}.csv"))).unwrap_or_default();
    parse(&list).into_iter().map(|(name, start, end)| Piece { path: dir.join(name), start, end }).filter(|p| p.path.is_file()).collect()
}
/// Lines of "name,start,end". The last one may still be half written.
pub fn parse(list: &str) -> Vec<(String, f64, f64)> {
    let whole = list.rfind('\n').map_or("", |i| &list[..i]);
    whole.lines().filter_map(|line| {
        let mut part = line.trim().rsplitn(3, ',');
        let (end, start, name) = (part.next()?.parse().ok()?, part.next()?.parse().ok()?, part.next()?.trim_matches('"'));
        let name = name.rsplit(['/', '\\']).next()?;
        (end > start && !name.is_empty() && !name.starts_with('.')).then(|| (name.to_string(), start, end))
    }).collect()
}
/// The pieces that cover the last `seconds`. They may come from more than one session.
pub fn last(all: &[Piece], seconds: f64) -> &[Piece] {
    let mut total = 0.0;
    let from = all.iter().rposition(|p| { total += p.end - p.start; total >= seconds - 0.05 }).unwrap_or(0);
    &all[from..]
}
pub fn length(pieces: &[Piece]) -> f64 { pieces.iter().map(|p| p.end - p.start).sum() }

/// One run of the recorder. A new one begins whenever the game opens another window.
#[derive(Clone, Debug, PartialEq)]
pub struct Session { pub name: String, pub label: String, pub began: u64, pub ended: u64, pub pieces: Vec<Piece> }
const BREAK: u64 = 10 * 60_000; // a longer pause means another evening, not a restart
const FORGET: u64 = 30 * 60_000;
fn sessions() -> Vec<Session> {
    let mut all: Vec<Session> = fs::read_dir(config::buffer()).into_iter().flatten().flatten().filter_map(|e| {
        let name = e.file_name().to_str()?.strip_suffix(".label")?.to_string();
        let list = config::buffer().join(format!("{name}.csv"));
        let began = name.strip_prefix('s')?.parse().ok()?;
        let ended = list.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(began, |d| d.as_millis() as u64);
        Some(Session { label: fs::read_to_string(e.path()).ok()?, pieces: pieces(&name), name, began, ended })
    }).collect();
    all.sort_by_key(|s| s.began);
    all
}
/// The newest recording with everything just before it that can be joined to it, oldest first.
pub fn chain(all: &[Session]) -> Vec<Piece> {
    let mut out: Vec<Piece> = Vec::new();
    let mut next: Option<&Session> = None;
    for s in all.iter().rev().filter(|s| !s.pieces.is_empty()) {
        // Another size or encoder cannot be joined without converting everything.
        if next.is_some_and(|n| n.label != s.label || n.began.saturating_sub(s.ended) > BREAK) { break; }
        out.splice(0..0, s.pieces.iter().cloned());
        next = Some(s);
    }
    out
}
pub fn history() -> Vec<Piece> { chain(&sessions()) }
/// Recording over the old: remove whatever is older than the chosen length.
pub fn prune(minutes: u32, current: Option<&str>) {
    let mut all = sessions();
    let now = crate::app::now();
    all.retain(|s| { let old = current != Some(s.name.as_str()) && now.saturating_sub(s.ended.max(s.began)) > FORGET; if old { clear(&s.name); } !old });
    let joined = chain(&all);
    let keep = last(&joined, minutes as f64 * 60.0 + PIECE);
    for s in &all {
        let mut left = s.pieces.len();
        for piece in s.pieces.iter().filter(|p| !keep.contains(p)) { if fs::remove_file(&piece.path).is_ok() { left -= 1; } }
        if left == 0 && current != Some(s.name.as_str()) { clear(&s.name); }
    }
}
fn clear(session: &str) {
    for entry in fs::read_dir(config::buffer()).into_iter().flatten().flatten() {
        if entry.file_name().to_str().is_some_and(|n| n.starts_with(&format!("{session}-")) || n.starts_with(&format!("{session}."))) { let _ = fs::remove_file(entry.path()); }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_piece_list_survives_a_half_written_line() {
        let list = "s1-000000.ts,0.000000,4.000000\n\"C:\\x\\s1-000001.ts\",4.000000,8.016000\ns1-0000";
        assert_eq!(parse(list), vec![("s1-000000.ts".into(), 0.0, 4.0), ("s1-000001.ts".into(), 4.0, 8.016)]);
        assert!(parse("s1-000000.ts,0,4").is_empty() && parse("").is_empty());
    }
    #[test]
    fn a_clip_covers_the_last_minutes_and_no_more_than_one_extra_piece() {
        let all: Vec<Piece> = (0..500).map(|i| Piece { path: format!("{i}").into(), start: i as f64 * 4.0, end: i as f64 * 4.0 + 4.0 }).collect();
        let clip = last(&all, 1200.0);
        assert_eq!(clip.len(), 300);
        assert_eq!(clip[0].start, 800.0);
        assert_eq!(last(&all[..5], 1200.0).len(), 5);
        assert!(last(&[], 60.0).is_empty());
    }
    fn session(began: u64, minutes: u64, label: &str) -> Session {
        let pieces = (0..minutes * 15).map(|i| Piece { path: format!("{began}-{i}").into(), start: i as f64 * 4.0, end: i as f64 * 4.0 + 4.0 }).collect();
        Session { name: format!("s{began}"), label: label.into(), began, ended: began + minutes * 60_000, pieces }
    }
    #[test]
    fn a_restarted_game_keeps_the_minutes_before_it() {
        let m = 60_000;
        let both = chain(&[session(0, 15, "a"), session(16 * m, 8, "a")]);
        let clip = last(&both, 1200.0);
        assert_eq!(length(clip), 1200.0);
        assert_eq!((clip[0].path.to_str(), clip[299].path.to_str()), (Some("0-45"), Some("960000-119")));
        assert_eq!(length(&chain(&[session(0, 15, "a"), session(16 * m, 8, "b")])), 480.0, "another size");
        assert_eq!(length(&chain(&[session(0, 15, "a"), session(60 * m, 8, "a")])), 480.0, "last night");
        assert_eq!(length(&chain(&[session(0, 15, "a"), session(16 * m, 0, "a")])), 900.0, "not started yet");
    }
    #[test]
    fn the_picture_keeps_its_shape_in_even_numbers() {
        let w = |width, height| Window { id: 1, width, height };
        assert_eq!(size(&w(2560, 1440), 1080), (1920, 1080));
        assert_eq!(size(&w(1281, 721), 1080), (1280, 720));
        assert_eq!(size(&w(3440, 1440), 1080), (2580, 1080));
    }
}
