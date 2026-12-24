"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import s from "./customize.module.css";

type Hsv = [number, number, number];
export function toHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, max === 0 ? 0 : d / max, max];
}
export function toHex([h, sat, v]: Hsv) {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1)); };
  return "#" + [f(5), f(3), f(1)].map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("");
}
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Brightness and saturation in the square, hue in the strip, and the hex code below. */
export default function ColorPicker({ value, label, onChange }: { value: string; label: string; onChange: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(value));
  const [text, setText] = useState(value.slice(1));
  const own = useRef(value);
  useEffect(() => {
    if (value === own.current) return;
    own.current = value;
    setHsv(toHsv(value));
    setText(value.slice(1));
  }, [value]);
  function set(next: Hsv) {
    setHsv(next); // kept apart from the hex code, because black and grey have no hue of their own
    own.current = toHex(next);
    setText(own.current.slice(1));
    onChange(own.current);
  }
  const drag = (move: (x: number, y: number) => void) => {
    const at = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); move(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)); };
    return { onPointerDown: (e: PointerEvent<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }, onPointerMove: (e: PointerEvent<HTMLDivElement>) => { if (e.buttons & 1) at(e); } };
  };
  const arrows = (run: (dx: number, dy: number) => void) => (e: React.KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); run(d[0], d[1]); }
  };
  return (
    <div className={s.color} role="group" aria-label={label}>
      <div className={s.shade} tabIndex={0} role="slider" aria-label="Saturation and brightness" aria-valuenow={Math.round(hsv[1] * 100)} aria-valuetext={own.current} style={{ background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv[0]} 100% 50%))` }}
        {...drag((x, y) => set([hsv[0], x, 1 - y]))} onKeyDown={arrows((dx, dy) => set([hsv[0], clamp(hsv[1] + dx * 0.02), clamp(hsv[2] - dy * 0.02)]))}>
        <i style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: own.current }} />
      </div>
      <div className={s.hue} tabIndex={0} role="slider" aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv[0])}
        {...drag((x) => set([Math.min(359.9, x * 360), hsv[1], hsv[2]]))} onKeyDown={arrows((dx, dy) => set([(hsv[0] + (dx - dy) * 3 + 360) % 360, hsv[1], hsv[2]]))}>
        <i style={{ left: `${(hsv[0] / 360) * 100}%` }} />
      </div>
      <label className={s.hex}>#<input value={text.toUpperCase()} maxLength={7} spellCheck={false} aria-label="Hex code" onChange={(e) => {
        const next = e.target.value.replace(/[^0-9a-fA-F]/g, "").slice(0, 6);
        setText(next);
        if (next.length === 6) { own.current = "#" + next.toLowerCase(); setHsv(toHsv(own.current)); onChange(own.current); }
      }} onBlur={() => setText(own.current.slice(1))} /></label>
    </div>
  );
}
