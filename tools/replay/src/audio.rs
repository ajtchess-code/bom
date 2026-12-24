//! Desktop sound on Windows, through the loopback mode of the default speakers.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use crate::timeline::Timeline;
use std::{io::Write, process::ChildStdin, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread, time::{Duration, Instant}};

type Queue = Arc<Mutex<Option<(Timeline, Instant)>>>; // empty until the recorder has started
pub struct Loopback { queue: Queue, rate: u32, stop: Arc<AtomicBool> }

fn listen(queue: Queue, broken: Arc<AtomicBool>, fixed: Option<u32>) -> Result<(cpal::Stream, u32, String), String> {
    let device = cpal::default_host().default_output_device().ok_or("No speakers were found.")?;
    let name = device.name().unwrap_or_default();
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let (rate, channels) = (supported.sample_rate().0, supported.channels() as usize);
    if fixed.is_some_and(|f| f != rate) { return Err("The new speakers use another sample rate.".into()); }
    let push = move |data: &[f32]| {
        let mut q = queue.lock().unwrap();
        let Some((line, start)) = q.as_mut() else { return };
        let mut stereo = Vec::with_capacity(data.len() / channels.max(1) * 2);
        for frame in data.chunks_exact(channels.max(1)) {
            let (l, r) = if channels > 1 { (frame[0], frame[1]) } else { (frame[0], frame[0]) };
            // Speech and shots often sit on the centre speaker of a surround setup.
            let centre = if channels >= 6 { frame[2] * 0.7 } else { 0.0 };
            stereo.extend([l + centre, r + centre].map(|s| (s.clamp(-1.0, 1.0) * 32767.0) as i16));
        }
        line.push(start.elapsed().as_secs_f64(), &stereo);
    };
    let failed = move |_| broken.store(true, Ordering::Relaxed);
    let config = supported.config();
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(&config, move |d: &[f32], _: &_| push(d), failed, None),
        cpal::SampleFormat::I16 => device.build_input_stream(&config, move |d: &[i16], _: &_| push(&d.iter().map(|&s| s as f32 / 32768.0).collect::<Vec<_>>()), failed, None),
        cpal::SampleFormat::I32 => device.build_input_stream(&config, move |d: &[i32], _: &_| push(&d.iter().map(|&s| s as f32 / 2147483648.0).collect::<Vec<_>>()), failed, None),
        other => return Err(format!("Unsupported sound format {other}")),
    }.map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((stream, rate, name))
}
impl Loopback {
    pub fn open() -> Result<(Loopback, u32), String> {
        // cpal keeps one handle to Windows audio for the whole process, but Windows unloads audio when the
        // last thread that uses it ends. The next recording would then crash, so hold on to it for good.
        static KEEP: std::sync::Once = std::sync::Once::new();
        KEEP.call_once(|| unsafe { let mut cookie = std::mem::zeroed(); windows_sys::Win32::System::Com::CoIncrementMTAUsage(&mut cookie); });
        let (queue, stop): (Queue, _) = (Arc::default(), Arc::new(AtomicBool::new(false)));
        let (tell, answer) = std::sync::mpsc::channel();
        let (q, s) = (queue.clone(), stop.clone());
        // The stream must live on one thread. It is reopened when the player switches headset.
        thread::spawn(move || {
            let broken = Arc::new(AtomicBool::new(false));
            let mut current = listen(q.clone(), broken.clone(), None);
            let _ = tell.send(current.as_ref().map(|(_, rate, _)| *rate).map_err(Clone::clone));
            let Ok((_, rate, _)) = &current else { return };
            let rate = *rate;
            while !s.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_secs(2));
                let name = cpal::default_host().default_output_device().and_then(|d| d.name().ok()).unwrap_or_default();
                let same = current.as_ref().is_ok_and(|(_, _, n)| *n == name);
                if broken.swap(false, Ordering::Relaxed) || !same {
                    current = Err(String::new()); // close the old stream first
                    if !name.is_empty() { current = listen(q.clone(), broken.clone(), Some(rate)); }
                }
            }
            drop(current);
        });
        let rate = answer.recv_timeout(Duration::from_secs(5)).map_err(|_| "Sound did not start.".to_string())??;
        Ok((Loopback { queue, rate, stop }, rate))
    }
    /// `start` is the moment that the recording counts from.
    pub fn feed(&mut self, pipe: ChildStdin, start: Instant) { pump(pipe, self.rate, self.queue.clone(), self.stop.clone(), start); }
}
impl Drop for Loopback { fn drop(&mut self) { self.stop.store(true, Ordering::Relaxed); } }

/// Keeps the recorder's sound track going when the PC has no speakers.
pub fn silence(pipe: ChildStdin, start: Instant) { pump(pipe, 48000, Arc::default(), Arc::new(AtomicBool::new(false)), start); }

fn pump(mut pipe: ChildStdin, rate: u32, queue: Queue, stop: Arc<AtomicBool>, start: Instant) {
    *queue.lock().unwrap() = Some((Timeline::new(rate), start));
    thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(20));
            let mut bytes = Vec::new();
            if let Some((line, start)) = queue.lock().unwrap().as_mut() { line.take(start.elapsed().as_secs_f64(), &mut bytes); }
            if pipe.write_all(&bytes).is_err() { return; } // the recorder has ended
        }
    });
}
