//! Turns pieces of the recording into a clip, its short preview and its picture.
use crate::capture::{command, tool, Kind, Piece};
use std::{fs::File, io, path::Path, process::Stdio};

pub const PREVIEW_SECONDS: f64 = 120.0;
const PREVIEW_MOST: u64 = 45_000_000; // Discord stops playing larger files inside a message

fn run(mut c: std::process::Command) -> Result<(), String> {
    let out = c.stderr(Stdio::piped()).output().map_err(|e| e.to_string())?;
    if out.status.success() { return Ok(()); }
    let text = String::from_utf8_lossy(&out.stderr);
    Err(text.lines().rev().take(3).collect::<Vec<_>>().join(" · "))
}
/// Joins pieces without re-encoding, so that 20 minutes take a second or two.
pub fn join(pieces: &[Piece], out: &Path) -> Result<(), String> {
    if pieces.is_empty() { return Err("Nothing has been recorded yet.".into()); }
    if cfg!(target_os = "macos") {
        let mut c = command(tool("replay-capture"));
        c.arg("join").arg(out).args(pieces.iter().map(|p| &p.path));
        return run(c);
    }
    let mut c = command(tool("ffmpeg"));
    c.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "mpegts", "-i", "pipe:0", "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", "-f", "mp4"]).arg(out);
    let mut child = c.stdin(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    if let Some(mut pipe) = child.stdin.take() {
        for piece in pieces {
            let Ok(mut file) = File::open(&piece.path) else { continue };
            if io::copy(&mut file, &mut pipe).is_err() { break; }
        }
    }
    let done = child.wait_with_output().map_err(|e| e.to_string())?;
    if done.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("The clip could not be written.").into()) }
}
/// A small copy of the end of the clip, which Discord plays inside the message.
pub fn preview(clip: &Path, out: &Path, seconds: f64, kind: Option<Kind>) -> Result<f64, String> {
    let length = seconds.min(PREVIEW_SECONDS);
    let (start, rate) = ((seconds - length).max(0.0), 2_600_000u64.min((PREVIEW_MOST as f64 * 8.0 / length.max(1.0)) as u64 - 128_000));
    if cfg!(target_os = "macos") {
        let mut c = command(tool("replay-capture"));
        c.arg("preview").arg(clip).arg(out).args([start.to_string(), length.to_string(), rate.to_string()]);
        return run(c).map(|_| length);
    }
    // The recorder's own encoder first, so that the game keeps its processor time.
    let mut names = Vec::new();
    if let Some(Kind::Ffmpeg(name)) = kind { if name != "h264_vaapi" { names.push(name); } }
    if matches!(kind, Some(Kind::Gsr)) { names.push("h264_nvenc"); }
    names.extend(if cfg!(windows) { ["h264_mf", "libopenh264"] } else { ["libx264", "libopenh264"] });
    let mut error = String::new();
    for name in names {
        let mut c = command(tool("ffmpeg"));
        c.args(["-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-ss", &format!("{start:.2}"), "-i"]).arg(clip);
        c.args(["-t", &format!("{length:.2}"), "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=-2:'min(720,ih)',fps=30,format=yuv420p", "-c:v", name]);
        if name == "libx264" { c.args(["-preset", "veryfast"]); }
        c.args(["-b:v", &rate.to_string(), "-maxrate", &(rate * 5 / 4).to_string(), "-bufsize", &(rate * 2).to_string(), "-g", "60"]);
        c.args(["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-f", "mp4"]).arg(out);
        match run(c) { Ok(()) => return Ok(length), Err(e) => error = e }
    }
    Err(error)
}
pub fn picture(clip: &Path, out: &Path, at: f64) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let mut c = command(tool("replay-capture"));
        c.arg("picture").arg(clip).arg(out).arg(at.to_string());
        return run(c);
    }
    let mut c = command(tool("ffmpeg"));
    c.args(["-hide_banner", "-loglevel", "error", "-y", "-ss", &format!("{at:.2}"), "-i"]).arg(clip);
    c.args(["-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "4", "-f", "image2", "-c:v", "mjpeg"]).arg(out);
    run(c)
}
