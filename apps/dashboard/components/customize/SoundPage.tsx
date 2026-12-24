"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import EmojiPicker, { EmojiView } from "./EmojiPicker";
import Requests from "./Requests";
import { api, kilobytes, toBase64, type Context, type Picked } from "./shared";
import { CUT, LONGEST, cut, fits, openSound, type Sound } from "./sound";
import s from "./customize.module.css";

const seconds = (n: number) => `${n.toFixed(1)} s`;

function SoundDialog({ context, onSent, onClose }: { context: Context; onSent: (name: string) => void; onClose: () => void }) {
  const [sound, setSound] = useState<Sound | null>(null);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState(CUT);
  const [clip, setClip] = useState<{ blob: Blob; url: string } | null>(null);
  const [volume, setVolume] = useState(100);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState<Picked | null>(null);
  const [picking, setPicking] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), player = useRef<HTMLAudioElement>(null), grab = useRef<number | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const total = sound?.audio.duration ?? 0, whole = Boolean(sound && start === 0 && length >= total && fits(sound));
  const taken = context.sounds.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());

  // Makes the real file a moment after the last change, so what plays here is what Discord gets.
  useEffect(() => {
    if (!sound) return;
    setClip(null);
    let url = "";
    const wait = setTimeout(() => {
      try {
        const blob = whole ? sound.file : cut(sound.audio, start, length);
        url = URL.createObjectURL(blob);
        setClip({ blob, url });
      } catch { setProblem("This sound could not be converted."); }
    }, 200);
    return () => { clearTimeout(wait); if (url) URL.revokeObjectURL(url); };
  }, [sound, start, length, whole]);
  useEffect(() => { if (player.current) player.current.volume = volume / 100; }, [volume, clip]);

  async function open(file?: File | null) {
    if (!file) return;
    setBusy("Opening"); setProblem("");
    try {
      const next = await openSound(file);
      setSound(next); setStart(0);
      setLength(fits(next) ? next.audio.duration : Math.min(CUT, next.audio.duration));
      if (!name) setName(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 32));
    } catch (e: any) { setProblem(e.message); }
    setBusy("");
  }
  const moveTo = (at: number) => setStart(Math.round(Math.max(0, Math.min(total - length, at)) * 100) / 100);
  const at = (e: PointerEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * total; };
  function toggle() {
    const p = player.current;
    if (!p || !clip) return;
    if (playing) p.pause(); else { p.currentTime = 0; void p.play().catch(() => setProblem("This clip could not be played.")); }
  }
  async function send() {
    setBusy("Sending"); setProblem("");
    try {
      await api("/media-requests", { kind: "SOUNDBOARD", name: name.trim(), volume: volume / 100, tags: !emoji ? "" : "id" in emoji ? emoji.id : emoji.char, data: await toBase64(clip!.blob) });
      onSent(name.trim());
    } catch (e: any) { setProblem(e.message); setBusy(""); }
  }
  return (
    <dialog ref={dialog} className={s.sticker} aria-label="Upload a sound" onCancel={(e) => { e.preventDefault(); if (picking) setPicking(false); else onClose(); }}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void open(e.dataTransfer.files[0]); }}>
      <header><div><h2>Upload a sound</h2><p>Any sound file works. Discord plays up to {LONGEST} seconds, so pick the part you want from a longer one.</p></div><button type="button" className={s.iconButton} aria-label="Close" onClick={onClose}>×</button></header>
      <div className={s.stickerBody}>
        <div className={s.field}><span>File <i>*</i></span>
          <div className={s.fake}><span>{busy === "Opening" ? "Opening" : sound ? sound.file.name : "Choose a file"}</span><button type="button" className="tinyButton" onClick={() => input.current?.click()}>Browse</button></div>
          <input ref={input} type="file" hidden accept="audio/*,video/mp4,video/webm,.mp3,.ogg,.wav,.m4a" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        {sound && (
          <div className={s.field}><span>Clip</span>
            <div className={s.wave}
              onPointerDown={(e) => { const t = at(e); e.currentTarget.setPointerCapture(e.pointerId); grab.current = t >= start && t <= start + length ? t - start : length / 2; moveTo(t - grab.current); }}
              onPointerMove={(e) => grab.current != null && moveTo(at(e) - grab.current)} onPointerUp={() => (grab.current = null)} onPointerCancel={() => (grab.current = null)}>
              <svg viewBox="0 0 240 60" preserveAspectRatio="none" aria-hidden="true">
                {sound.peaks.map((p, i) => { const t = (i / 240) * total; return <rect key={i} x={i + 0.15} y={30 - Math.max(1, p * 27)} width="0.7" height={Math.max(2, p * 54)} data-in={t >= start && t < start + length} />; })}
              </svg>
              <b style={{ left: `${(start / total) * 100}%`, width: `${(Math.min(length, total) / total) * 100}%` }} />
            </div>
            <div className={s.waveRow}>
              <button type="button" className="outlineButton" disabled={!clip} onClick={toggle}>{playing ? "Stop" : "Play"}</button>
              <small className={s.hint} role="status">{seconds(Math.min(length, total))}{clip ? ` · ${kilobytes(clip.blob.size)}` : ""}{total > length + 0.05 ? ` of ${seconds(total)}. Drag the box to another part.` : ""}</small>
            </div>
            {total > 0.6 && (<>
              {total > length + 0.05 && <label className={s.slide}><span>Start</span><input type="range" min={0} max={Math.max(0, total - length)} step={0.05} value={start} onChange={(e) => moveTo(Number(e.target.value))} /><output>{seconds(start)}</output></label>}
              <label className={s.slide}><span>Length</span><input type="range" min={0.5} max={Math.min(total, fits(sound) ? LONGEST : CUT)} step={0.05} value={length} onChange={(e) => { const next = Number(e.target.value); setLength(next); setStart((v) => Math.max(0, Math.min(v, total - next))); }} /><output>{seconds(length)}</output></label>
            </>)}
            {clip && <audio ref={player} src={clip.url} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />}
          </div>
        )}
        <label className={s.field}><span>Sound Name <i>*</i></span><input value={name} maxLength={32} placeholder="ex: broadside" aria-invalid={taken} onChange={(e) => setName(e.target.value)} /></label>
        {taken && <p className={s.problem} role="alert">The server already has a sound with this name.</p>}
        <div className={s.field}><span>Related Emoji</span>
          <button type="button" className={s.fake} aria-expanded={picking} onClick={() => setPicking(!picking)}>{emoji ? <><EmojiView emoji={emoji} size={22} /><span>{"id" in emoji ? `:${emoji.name}:` : emoji.name}</span></> : <span>Click to select</span>}</button>
          {picking && <div className={s.pickerInline}><EmojiPicker servers={context.servers.slice(0, 1)} onPick={(e) => { setEmoji(e); setPicking(false); }} /></div>}
        </div>
        <label className={s.slide}><span>Volume</span><input type="range" min={5} max={100} step={5} value={volume} onChange={(e) => setVolume(Number(e.target.value))} /><output>{volume}%</output></label>
      </div>
      <footer>{problem && <p className={s.problem} role="alert">{problem}</p>}
        <button type="button" className="outlineButton" onClick={onClose}>Never Mind</button>
        <button type="button" className="goldButton" disabled={Boolean(busy) || !clip || name.trim().length < 2 || taken} onClick={() => void send()}>{busy === "Sending" ? "Sending" : "Upload"}</button></footer>
    </dialog>
  );
}
/** The sounds the server has now. One plays at a time. */
function Sounds({ sounds }: { sounds: Context["sounds"] }) {
  const player = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState<string | null>(null);
  useEffect(() => () => player.current?.pause(), []);
  function play(x: Context["sounds"][number]) {
    player.current?.pause();
    if (on === x.id) return setOn(null);
    const a = new Audio(`https://cdn.discordapp.com/soundboard-sounds/${x.id}`);
    a.volume = Math.max(0, Math.min(1, x.volume));
    a.onended = a.onerror = () => setOn((v) => (v === x.id ? null : v));
    player.current = a;
    setOn(x.id);
    void a.play().catch(() => setOn(null));
  }
  return (
    <section className={s.requests}><h2>In the server</h2>
      <div className={s.sounds}>{sounds.map((x) => <button key={x.id} type="button" aria-pressed={on === x.id} onClick={() => play(x)}>{x.emoji ? <EmojiView emoji={x.emoji} size={20} /> : <span className={s.char}>🔊</span>}<span>{x.name}</span></button>)}</div>
    </section>
  );
}
export default function SoundPage({ context, me }: { context: Context; me: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [round, setRound] = useState(0);
  const full = context.free.sound === 0;
  return (
    <div className={s.page}>
      <header className={s.top}><h1>Soundboard</h1><p>Add a sound to the server's soundboard. Officers listen to it before it is added.</p></header>
      <div className={s.start}><button type="button" className="goldButton" disabled={full} onClick={() => setOpen(true)}>Upload Sound</button><small>{full ? "Every slot is taken. An officer has to remove a sound first." : `${context.free.sound} free slots`}</small></div>
      {notice && <p className={s.notice} role="status">{notice}</p>}
      <Requests path="/media-requests" me={me} kinds={["SOUNDBOARD"]} round={round} />
      {context.sounds.length > 0 && <Sounds sounds={context.sounds} />}
      {open && <SoundDialog context={context} onClose={() => setOpen(false)} onSent={(name) => { setOpen(false); setRound((n) => n + 1); setNotice(`${name} was sent to Admiralty for approval. You get a message when it is decided.`); }} />}
    </div>
  );
}
