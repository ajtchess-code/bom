"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Edit, Opened } from "./shared";
import s from "./customize.module.css";

type View = { rotate: 0 | 90 | 180 | 270; flip: boolean; zoom: number; x: number; y: number };
const start: View = { rotate: 0, flip: false, zoom: 0, x: 0, y: 0 };
const BOX = 290, STRONGEST = 8;

/** Where the picture lies inside the square, from the middle, at `size` pixels wide. */
function place(p: Opened, v: View, size: number) {
  const sideways = v.rotate % 180 !== 0, w = sideways ? p.height : p.width, h = sideways ? p.width : p.height;
  const scale = (size / Math.max(w, h)) * Math.pow(STRONGEST, v.zoom);
  return { w: w * scale, h: h * scale, scale, x: v.x * size, y: v.y * size };
}
/** The picture may move freely inside the square, or as long as it still fills the square. */
function hold(p: Opened, v: View): View {
  const q = place(p, v, 1), limit = (length: number) => Math.abs(length - 1) / 2;
  const keep = (n: number, most: number) => Math.min(most, Math.max(-most, n));
  return { ...v, x: keep(v.x, limit(q.w)), y: keep(v.y, limit(q.h)) };
}
export function editOf(p: Opened, v: View): Edit {
  const q = place(p, v, 1), size = 1 / q.scale;
  return { size, x: (q.w / 2 - 0.5 - q.x) * size, y: (q.h / 2 - 0.5 - q.y) * size, rotate: v.rotate, flip: v.flip };
}
/** The cut-out picture at any size. It keeps moving, because the browser plays the file itself. */
export function Cut({ picture, view, size }: { picture: Opened; view: View; size: number }) {
  const q = place(picture, view, size);
  return (
    <img
      src={picture.url} alt="" draggable={false} className={s.cut}
      style={{ width: picture.width, height: picture.height, transform: `translate(-50%,-50%) translate(${q.x}px,${q.y}px) scaleX(${view.flip ? -1 : 1}) rotate(${view.rotate}deg) scale(${q.scale})` }}
    />
  );
}
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export default function ImageEditor({ title, picture, side, finish, busy, onFinish, onClose }: {
  title: string; picture: Opened; finish: string; busy?: boolean;
  side?: (cut: (size: number) => ReactNode) => ReactNode;
  onFinish: (edit: Edit) => void; onClose: () => void;
}) {
  const [view, setView] = useState<View>(start);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null);
  const change = (next: Partial<View> | ((v: View) => Partial<View>)) =>
    setView((v) => hold(picture, { ...v, ...(typeof next === "function" ? next(v) : next) }));
  const zoom = (by: number) => change((v) => ({ zoom: Math.min(1, Math.max(0, v.zoom + by)) }));
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    // React listens to the wheel passively, which would scroll the page behind.
    const el = stage.current!, wheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY < 0 ? 0.05 : -0.05); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const cut = (size: number) => (
    <span className={s.cutBox} style={{ width: size, height: size }}><Cut picture={picture} view={view} size={size} /></span>
  );
  return (
    <dialog ref={dialog} className={`${s.editor} ${side ? "" : s.editorOnly}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className={s.stagePane}>
        <header>
          <button type="button" className={s.iconButton} aria-label="Close" onClick={onClose}><Icon d="M5 5l14 14M19 5L5 19" /></button>
          <h2>{title}</h2>
          <button type="button" className={s.iconButton} aria-label="Start again" title="Start again" onClick={() => setView(start)}><Icon d="M4 5v5h5M4.6 10a8 8 0 1 1-.5 4" /></button>
        </header>
        <div
          ref={stage} className={s.stage} tabIndex={0} role="application" aria-label="Move the picture with the arrow keys, and zoom with plus and minus"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY }; }}
          onPointerMove={(e) => {
            const from = drag.current;
            if (!from) return;
            const dx = (e.clientX - from.x) / BOX, dy = (e.clientY - from.y) / BOX;
            drag.current = { x: e.clientX, y: e.clientY };
            change((v) => ({ x: v.x + dx, y: v.y + dy }));
          }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
          onKeyDown={(e) => {
            const step = 0.02, move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
            if (move[e.key]) { e.preventDefault(); change((v) => ({ x: v.x + move[e.key][0], y: v.y + move[e.key][1] })); }
            else if (e.key === "+" || e.key === "=") zoom(0.05);
            else if (e.key === "-") zoom(-0.05);
          }}
        >
          <div className={s.outside} style={{ width: BOX, height: BOX }}><Cut picture={picture} view={view} size={BOX} /></div>
          <div className={s.square} style={{ width: BOX, height: BOX }}><Cut picture={picture} view={view} size={BOX} /></div>
          <small style={{ marginTop: BOX + 40 }}>Drag image to reposition</small>
        </div>
        <div className={s.tools}>
          <button type="button" className={s.iconButton} aria-label="Turn" title="Turn" onClick={() => change((v) => ({ rotate: ((v.rotate + (v.flip ? 270 : 90)) % 360) as View["rotate"], x: -v.y, y: v.x }))}><Icon d="M9 4 5 8l4 4M5 8h7a4 4 0 0 1 4 4v0M8 15h9v6H8z" /></button>
          <button type="button" className={s.iconButton} aria-label="Mirror" title="Mirror" aria-pressed={view.flip} onClick={() => change((v) => ({ flip: !v.flip, x: -v.x }))}><Icon d="M12 3v18M8 6H4v12h4M16 6h1M20 6v1M20 10v4M20 17v1M16 18h1" /></button>
          <i />
          <button type="button" className={s.iconButton} aria-label="Zoom out" onClick={() => zoom(-0.1)}><Icon d="M16 16l5 5M7 10h6M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" /></button>
          <input type="range" min="0" max="1" step="0.01" value={view.zoom} aria-label="Zoom" onChange={(e) => change({ zoom: Number(e.target.value) })} />
          <button type="button" className={s.iconButton} aria-label="Zoom in" onClick={() => zoom(0.1)}><Icon d="M16 16l5 5M7 10h6M10 7v6M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" /></button>
          {!side && <button type="button" className="goldButton" disabled={busy} onClick={() => onFinish(editOf(picture, view))}>{busy ? "Working" : finish}</button>}
        </div>
      </div>
      {side && (
        <div className={s.sidePane}>
          {side(cut)}
          <button type="button" className="goldButton" disabled={busy} onClick={() => onFinish(editOf(picture, view))}>{busy ? "Working" : finish}</button>
        </div>
      )}
    </dialog>
  );
}
