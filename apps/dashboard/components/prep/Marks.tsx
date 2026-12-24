"use client";
// Draws the shapes of a plan as SVG. Pointer handling lives in Surface.tsx.
import { type PointerEvent as ReactPointerEvent } from "react";
import {
  SHIPS,
  TIERS,
  arc,
  arcD,
  arrowParts,
  box,
  compassName,
  curveD,
  dotPoints,
  groupOf,
  hullPath,
  midPoint,
  norm360,
  sailPath,
  shipOf,
  smoothPath,
  type Group,
  type Point,
  type Shape,
  type ShipSize,
} from "./drawing";

const INK = "#080909";
function Text({ at, color, size = 18, children }: { at: Point; color: string; size?: number; children: string }) {
  return (
    <text x={at[0]} y={at[1]} textAnchor="middle" fill={color} stroke={INK} strokeWidth="4" strokeLinejoin="round" paintOrder="stroke" fontSize={size} fontWeight="700">
      {children}
    </text>
  );
}
/** A ship seen from above, bow up, centered on 0,0. */
export function ShipGlyph({ size, color }: { size: ShipSize; color: string }) {
  const s = SHIPS[size] ?? SHIPS.frigate,
    h = s.length / 2;
  return (
    <>
      <line x1="0" y1={-h + 3} x2="0" y2={-h - s.length * 0.13} stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <path d={hullPath(s)} fill={color} stroke={INK} strokeWidth="2.2" strokeLinejoin="round" />
      <path d={hullPath({ length: s.length * 0.8, beam: s.beam * 0.58 })} fill="rgba(8,9,9,.32)" />
      {size === "siege" && (
        <>
          <circle cy={-h * 0.28} r={s.beam * 0.27} fill={INK} />
          <circle cy={-h * 0.28} r={s.beam * 0.13} fill="#f4efe2" />
        </>
      )}
      {s.sails.map((v) => (
        <g key={v[0]}>
          <path d={sailPath(v)} fill="#f7f2e6" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
          <circle cy={v[0]} r="1.8" fill={INK} />
        </g>
      ))}
    </>
  );
}

function Mark({ s }: { s: Shape }) {
  const ink = s.color === "rainbow" ? `url(#rainbow-${s.id})` : s.color,
    c = s.points[0];
  if (s.tool === "ship") {
    const h = shipOf(s).length / 2;
    return (
      <g transform={`translate(${c[0]} ${c[1]})`}>
        <g transform={`rotate(${s.heading ?? 0})`}>
          <ShipGlyph size={s.size ?? "frigate"} color={ink} />
        </g>
        {s.label && <Text at={[0, h + 24]} color={ink} size={16}>{s.label}</Text>}
      </g>
    );
  }
  if (s.tool === "tower")
    return (
      <g transform={`translate(${c[0]} ${c[1]})`}>
        <path d="M-13,17 L-10,-7 H-15 V-18 H-8 V-13 H-3.5 V-18 H3.5 V-13 H8 V-18 H15 V-7 H10 L13,17 Z" fill="#23262b" stroke={ink} strokeWidth="2.4" strokeLinejoin="round" />
        <text y="11" textAnchor="middle" fill={ink} fontSize="15" fontWeight="800">
          {s.number ?? 1}
        </text>
        {s.label && <Text at={[0, 38]} color={ink} size={16}>{s.label}</Text>}
      </g>
    );
  if (s.tool === "zone") {
    const b = box(s);
    return (
      <>
        <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="4" fill={ink} fillOpacity=".17" stroke={ink} strokeWidth={Math.max(2, s.width * 0.65)} strokeDasharray="12 7" />
        {s.label && <Text at={[b.x + b.w / 2, b.y + b.h / 2 + 6]} color={ink}>{s.label}</Text>}
      </>
    );
  }
  if (s.tool === "cone") {
    const a = arc(s),
      r = (a.heading * Math.PI) / 180;
    return (
      <>
        <path d={arcD(s)} fill={ink} fillOpacity=".2" stroke={ink} strokeWidth={Math.max(1.5, s.width * 0.5)} strokeLinejoin="round" />
        {s.label && <Text at={[a.center[0] + Math.sin(r) * a.range * 0.62, a.center[1] - Math.cos(r) * a.range * 0.62 + 6]} color={ink} size={16}>{s.label}</Text>}
      </>
    );
  }
  const mid = midPoint(s.points);
  const label = s.label && <Text at={[mid[0], mid[1] - 12 - s.width / 2]} color={ink}>{s.label}</Text>;
  if (s.tool === "dots")
    return (
      <>
        {dotPoints(s.points, s.width).map((p, i) => (
          <circle key={i} cx={p[0]} cy={p[1]} r={Math.max(3, s.width)} fill={ink} />
        ))}
        {label}
      </>
    );
  const a = s.tool === "arrow" ? arrowParts(s.points, s.width) : null;
  return (
    <>
      <path d={curveD(a ? a.line : smoothPath(s.points))} fill="none" stroke={ink} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" />
      {a && <path d={`M${a.head.map((p) => p.join(",")).join(" L")} Z`} fill={ink} stroke={ink} strokeWidth={Math.min(3, s.width * 0.6)} strokeLinejoin="round" />}
      {label}
    </>
  );
}

const RAINBOW = ["#e04f50", "#e1bf43", "#53b96e", "#4f8edb", "#9a68d8", "#e05ea5"];
export function Marks({ shapes, hidden }: { shapes: Shape[]; hidden: Set<Group> }) {
  return (
    <g style={{ pointerEvents: "none" }}>
      {shapes
        .filter((s) => !hidden.has(groupOf(s)))
        .map((s) => (
          <g key={s.id}>
            {s.color === "rainbow" && (
              // Sized to the shape itself, so a straight level line gets its colors too.
              <linearGradient id={`rainbow-${s.id}`} gradientUnits="userSpaceOnUse" {...span(s)}>
                {RAINBOW.map((c, i) => (
                  <stop key={c} offset={i / (RAINBOW.length - 1)} stopColor={c} />
                ))}
              </linearGradient>
            )}
            <Mark s={s} />
          </g>
        ))}
    </g>
  );
}
function span(s: Shape) {
  if (s.tool === "ship" || s.tool === "tower") return { x1: -20, y1: -20, x2: 20, y2: 20 };
  // Along the path from its start to its end, unless it comes back to where it began.
  const a = s.points[0],
    b = s.points[s.points.length - 1];
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 40) return { x1: a[0], y1: a[1], x2: b[0], y2: b[1] };
  const xs = s.points.map((p) => p[0]),
    ys = s.points.map((p) => p[1]);
  return { x1: Math.min(...xs) - 2, y1: Math.min(...ys) - 2, x2: Math.max(...xs) + 2, y2: Math.max(...ys) + 2 };
}

export const DIAL = { x: 86, y: 86, r: 60 };
/** Compass in the map corner: the arrow shows where the wind blows, the ring shows the sailing bands. */
export function WindDial({ wind, onPointerDown }: { wind: number; onPointerDown?: (e: ReactPointerEvent) => void }) {
  const from = norm360(wind + 180),
    at = (deg: number, r: number) => {
      const a = (deg * Math.PI) / 180;
      return [DIAL.x + Math.sin(a) * r, DIAL.y - Math.cos(a) * r];
    };
  const band = (t: (typeof TIERS)[number], sign: 1 | -1) =>
    `M${at(from + sign * t.min, DIAL.r)} A${DIAL.r},${DIAL.r} 0 0 ${sign === 1 ? 1 : 0} ${at(from + sign * Math.min(t.max, 180), DIAL.r)}`;
  return (
    <g
      aria-label={`Wind from ${compassName(from)}`}
      onPointerDown={onPointerDown}
      style={{ pointerEvents: onPointerDown ? "auto" : "none", cursor: onPointerDown ? "grab" : undefined }}
    >
      <circle cx={DIAL.x} cy={DIAL.y} r={DIAL.r + 12} fill="rgba(8,9,9,.72)" stroke="rgba(255,255,255,.18)" />
      {TIERS.map((t) => (
        <path key={t.key} d={`${band(t, 1)} ${band(t, -1)}`} stroke={t.color} strokeWidth="7" fill="none" />
      ))}
      {["N", "E", "S", "W"].map((n, i) => {
        const p = at(i * 90, DIAL.r - 14);
        return (
          <text key={n} x={p[0]} y={p[1] + 4} textAnchor="middle" fill="#9aa2ae" fontSize="11" fontWeight="700">
            {n}
          </text>
        );
      })}
      <g transform={`translate(${DIAL.x} ${DIAL.y}) rotate(${wind})`}>
        <line y1={DIAL.r - 24} y2={-(DIAL.r - 26)} stroke="#f3f4f6" strokeWidth="4" strokeLinecap="round" />
        <polygon points={`0,${-(DIAL.r - 14)} 9,${-(DIAL.r - 30)} -9,${-(DIAL.r - 30)}`} fill="#f3f4f6" />
      </g>
      <text x={DIAL.x} y={DIAL.y + DIAL.r + 30} textAnchor="middle" fill="#f3f4f6" stroke={INK} strokeWidth="4" paintOrder="stroke" fontSize="14" fontWeight="700">
        Wind from {compassName(from)}
      </text>
    </g>
  );
}
