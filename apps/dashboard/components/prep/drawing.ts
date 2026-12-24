// Everything that can be drawn on a prep map or over a video, as plain data and plain geometry.
// No React here, so the tests can use it directly.
export type Point = [number, number];
export type Tool = "select" | "ship" | "arrow" | "line" | "dots" | "zone" | "cone" | "tower" | "eraser";
export type ShapeTool = Exclude<Tool, "select" | "eraser">;
export type Group = "Mainline" | "Flank" | "Siege" | "Enemy";
export type ShipSize = "small" | "frigate" | "line" | "first" | "siege";
export type LineMode = "free" | "straight";
/**
 * points: a path for arrow, line and dots; two opposite corners for a zone;
 * the ship and the middle of the far edge for a firing arc (cone); one point for a ship or tower.
 */
export type Shape = {
  id: string;
  tool: ShapeTool;
  points: Point[];
  color: string;
  width: number;
  label: string;
  /** The label group it belongs to, used to show and hide it. Old plans may hold "Main" or "Notes". */
  layer: string;
  size?: ShipSize;
  heading?: number;
  spread?: number;
  number?: number;
};

export const W = 1200,
  H = 900;
const D2R = Math.PI / 180;
export const norm360 = (a: number) => ((a % 360) + 360) % 360;
export const rid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
export const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Compass direction from a to b: 0 is up, 90 is right. */
export const bearing = (a: Point, b: Point) => norm360(Math.atan2(b[0] - a[0], a[1] - b[1]) / D2R);
export const along = (p: Point, heading: number, far: number): Point => [
  p[0] + Math.sin(heading * D2R) * far,
  p[1] - Math.cos(heading * D2R) * far,
];
const round = (p: Point): Point => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

export const GROUPS: { name: Group; letter: string; color: string }[] = [
  { name: "Mainline", letter: "M", color: "#53b96e" },
  { name: "Flank", letter: "F", color: "#4f8edb" },
  { name: "Siege", letter: "S", color: "#e1bf43" },
  { name: "Enemy", letter: "E", color: "#dc4b45" },
];
export const COLORS: [string, string][] = [
  ["#dc4b45", "Red"],
  ["#53b96e", "Green"],
  ["#e1bf43", "Yellow"],
  ["#f1f2ee", "White"],
  ["#4f8edb", "Blue"],
  ["rainbow", "Rainbow"],
];
export const WIDTHS = [2, 4, 6, 9, 13];
export const groupOf = (s: Pick<Shape, "layer">): Group =>
  GROUPS.find((g) => g.name === s.layer)?.name ?? "Mainline";

// ---- Ships ----
type Hull = { name: string; rates: string; length: number; beam: number; sails: [number, number][] };
export const SHIPS: Record<ShipSize, Hull> = {
  small: { name: "Small ship", rates: "6th and 7th rate", length: 36, beam: 11, sails: [[-2, 25]] },
  frigate: { name: "Frigate", rates: "4th and 5th rate", length: 48, beam: 13, sails: [[-9, 27], [9, 30]] },
  line: { name: "Ship of the line", rates: "2nd and 3rd rate", length: 62, beam: 17, sails: [[-17, 31], [2, 38], [20, 28]] },
  first: { name: "First rate", rates: "1st rate", length: 78, beam: 22, sails: [[-22, 39], [2, 49], [25, 36]] },
  siege: { name: "Siege ship", rates: "Mortars", length: 50, beam: 20, sails: [[12, 34]] },
};
export const SHIP_SIZES = Object.keys(SHIPS) as ShipSize[];
export const shipOf = (s: Shape) => SHIPS[s.size ?? "frigate"] ?? SHIPS.frigate;
/** Top-down hull, bow up. */
export function hullPath({ length: l, beam: b }: Pick<Hull, "length" | "beam">) {
  const h = l / 2,
    w = b / 2;
  return `M0,${-h} C${w * 0.75},${-h * 0.72} ${w},${-h * 0.35} ${w},0 L${w * 0.82},${h * 0.78} Q${w * 0.76},${h} ${w * 0.5},${h} L${-w * 0.5},${h} Q${-w * 0.76},${h} ${-w * 0.82},${h * 0.78} L${-w},0 C${-w},${-h * 0.35} ${-w * 0.75},${-h * 0.72} 0,${-h} Z`;
}
/** A sail filled by wind from behind. */
export const sailPath = ([y, w]: [number, number]) =>
  `M${-w / 2},${y} C${-w * 0.36},${y - w * 0.3} ${w * 0.36},${y - w * 0.3} ${w / 2},${y} Q0,${y - w * 0.09} ${-w / 2},${y} Z`;

// ---- Freehand paths ----
export function pathLength(pts: Point[]) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += dist(pts[i - 1], pts[i]);
  return n;
}
/** Points at an even distance along a path, always starting at its first point. */
export function resample(pts: Point[], gap: number, keepEnd = true): Point[] {
  if (pts.length < 2) return pts.slice();
  const out: Point[] = [pts[0]];
  let need = gap;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = dist(a, b);
    while (d >= need && d > 0) {
      const t = need / d;
      a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      out.push(a);
      d = dist(a, b);
      need = gap;
    }
    need -= d;
  }
  if (keepEnd) {
    const end = pts[pts.length - 1];
    if (dist(out[out.length - 1], end) < gap * 0.5 && out.length > 1) out[out.length - 1] = end;
    else out.push(end);
  }
  return out;
}
const GAP = 6;
const smoothed = new WeakMap<Point[], Point[]>();
/** Takes the hand shake out of a drawn path. The two ends stay exactly where they were drawn. */
export function smoothPath(pts: Point[]): Point[] {
  if (pts.length < 3) return pts;
  const known = smoothed.get(pts);
  if (known) return known;
  let p = resample(pts, GAP);
  for (let pass = 0; pass < 20; pass++)
    p = p.map((v, i) =>
      i === 0 || i === p.length - 1
        ? v
        : [(p[i - 1][0] + 2 * v[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * v[1] + p[i + 1][1]) / 4],
    );
  smoothed.set(pts, p);
  return p;
}
const f1 = (n: number) => Math.round(n * 10) / 10;
/** A curve through the middle of every step, so no corner shows at any zoom. */
export function curveD(p: Point[]) {
  if (!p.length) return "";
  if (p.length < 3) return `M${p.map((q) => `${f1(q[0])},${f1(q[1])}`).join(" L")}`;
  let d = `M${f1(p[0][0])},${f1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const end = i === p.length - 2 ? p[i + 1] : ([(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2] as Point);
    d += ` Q${f1(p[i][0])},${f1(p[i][1])} ${f1(end[0])},${f1(end[1])}`;
  }
  return d;
}
/** The part of a path left after taking `cut` off its end. */
function trimEnd(p: Point[], cut: number): Point[] {
  const out = p.slice();
  while (out.length > 1) {
    const b = out[out.length - 1],
      a = out[out.length - 2],
      d = dist(a, b);
    if (d > cut) {
      const t = (d - cut) / d;
      out[out.length - 1] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      return out;
    }
    cut -= d;
    out.pop();
  }
  return out;
}
/**
 * An arrow: the head sits on the last stretch of the line and points the way that stretch runs,
 * and the line stops inside the head, so the two always meet square.
 */
export function arrowParts(points: Point[], width: number): { line: Point[]; head: Point[] } {
  const p = smoothPath(points),
    total = pathLength(p),
    tip = p[p.length - 1];
  const len = Math.min(15 + width * 2.6, Math.max(total * 0.7, 8)),
    half = len * 0.46;
  const line = trimEnd(p, len * 0.8),
    base = line[line.length - 1],
    d = dist(base, tip) || 1,
    ux = (tip[0] - base[0]) / d,
    uy = (tip[1] - base[1]) / d,
    back: Point = [tip[0] - ux * len, tip[1] - uy * len];
  return {
    line,
    head: [
      tip,
      [back[0] - uy * half, back[1] + ux * half],
      base,
      [back[0] + uy * half, back[1] - ux * half],
    ],
  };
}
/** Evenly spaced dots, however fast the path was drawn. */
export const dotPoints = (points: Point[], width: number) =>
  resample(smoothPath(points), Math.max(14, width * 3.4), false);
/** Where a path's label goes. */
export function midPoint(points: Point[]): Point {
  const p = smoothPath(points);
  if (p.length === 2) return [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
  return p[Math.floor(p.length / 2)];
}

// ---- Zones and arcs ----
export function box(s: Shape) {
  const [a, b = a] = s.points;
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.abs(a[0] - b[0]),
    h: Math.abs(a[1] - b[1]),
  };
}
/** The corner under the pointer, or the nearest one that makes a perfect square. */
export function boxCorner(from: Point, to: Point, square: boolean): Point {
  if (!square) return to;
  const n = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  return [from[0] + n * (to[0] < from[0] ? -1 : 1), from[1] + n * (to[1] < from[1] ? -1 : 1)];
}
export const ARC_RANGE = 170,
  ARC_SPREAD = 50;
export function arc(s: Shape) {
  const [c, t = along(c, 0, ARC_RANGE)] = s.points;
  return { center: c, heading: bearing(c, t), range: dist(c, t), spread: s.spread ?? ARC_SPREAD };
}
export function arcD(s: Shape) {
  const a = arc(s),
    p = (h: number) => along(a.center, h, a.range).map(f1).join(","),
    r = f1(a.range);
  return `M${a.center.map(f1).join(",")} L${p(a.heading - a.spread / 2)} A${r},${r} 0 ${a.spread > 180 ? 1 : 0} 1 ${p(a.heading + a.spread / 2)} Z`;
}

// ---- Touching, moving and reshaping ----
function toSegment(p: Point, a: Point, b: Point) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    n = dx * dx + dy * dy,
    t = n ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function toPath(p: Point, pts: Point[]) {
  if (pts.length === 1) return dist(p, pts[0]);
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, toSegment(p, pts[i - 1], pts[i]));
  return d;
}
/** How far a point is from the ink of a shape. Inside a ship or tower counts as 0. */
export function distanceTo(s: Shape, p: Point): number {
  const c = s.points[0];
  if (s.tool === "ship") return Math.max(0, dist(p, c) - shipOf(s).length * 0.42);
  if (s.tool === "tower") return Math.max(0, dist(p, c) - 18);
  if (s.tool === "zone") {
    const b = box(s);
    return toPath(p, [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]]);
  }
  if (s.tool === "cone") {
    const a = arc(s),
      rim: Point[] = [a.center];
    for (let i = 0; i <= 12; i++) rim.push(along(a.center, a.heading + a.spread * (i / 12 - 0.5), a.range));
    rim.push(a.center);
    return toPath(p, rim);
  }
  return Math.max(0, toPath(p, smoothPath(s.points)) - s.width / 2);
}
/** True when the point is on the see-through inside of a zone or arc. */
export function covers(s: Shape, p: Point) {
  if (s.tool === "zone") {
    const b = box(s);
    return p[0] >= b.x && p[0] <= b.x + b.w && p[1] >= b.y && p[1] <= b.y + b.h;
  }
  if (s.tool === "cone") {
    const a = arc(s);
    let off = Math.abs(bearing(a.center, p) - a.heading);
    if (off > 180) off = 360 - off;
    return dist(a.center, p) <= a.range && off <= a.spread / 2;
  }
  return false;
}
/** The shape under the pointer: the closest ink first, then the inside of the topmost zone or arc. */
export function pick(shapes: Shape[], p: Point, reach: number): Shape | null {
  let best: Shape | null = null,
    d = reach;
  for (const s of shapes) {
    const n = distanceTo(s, p);
    if (n <= d) ((best = s), (d = n));
  }
  return best ?? [...shapes].reverse().find((s) => covers(s, p)) ?? null;
}
/** Everything an eraser touches while moving from a to b, however fast it moved. */
export function touched(shapes: Shape[], a: Point, b: Point, reach: number): Set<string> {
  const path = resample([a, b], Math.max(4, reach / 2)),
    out = new Set<string>();
  for (const s of shapes) if (path.some((p) => distanceTo(s, p) <= reach)) out.add(s.id);
  return out;
}
/** Moves a shape, stopping before its middle leaves the map. */
export function moveShape(s: Shape, dx: number, dy: number, w = W, h = H): Shape {
  const xs = s.points.map((p) => p[0]),
    ys = s.points.map((p) => p[1]);
  const single = s.tool === "cone";
  const cx = single ? xs[0] : (Math.min(...xs) + Math.max(...xs)) / 2,
    cy = single ? ys[0] : (Math.min(...ys) + Math.max(...ys)) / 2;
  dx = Math.max(-cx, Math.min(w - cx, dx));
  dy = Math.max(-cy, Math.min(h - cy, dy));
  return { ...s, points: s.points.map((p) => round([p[0] + dx, p[1] + dy])) };
}
export type Handle = { key: string; at: Point };
/** The grips shown on a selected shape. */
export function handles(s: Shape): Handle[] {
  if (s.tool === "zone") {
    const b = box(s);
    return [
      { key: "nw", at: [b.x, b.y] },
      { key: "ne", at: [b.x + b.w, b.y] },
      { key: "se", at: [b.x + b.w, b.y + b.h] },
      { key: "sw", at: [b.x, b.y + b.h] },
    ];
  }
  if (s.tool === "cone") {
    const a = arc(s);
    return [
      { key: "aim", at: s.points[1] ?? along(a.center, a.heading, a.range) },
      { key: "spread", at: along(a.center, a.heading + a.spread / 2, a.range) },
    ];
  }
  if (s.tool === "ship") return [{ key: "turn", at: along(s.points[0], s.heading ?? 0, shipOf(s).length / 2 + 26) }];
  if (s.tool !== "tower" && s.points.length === 2)
    return [
      { key: "start", at: s.points[0] },
      { key: "end", at: s.points[1] },
    ];
  return [];
}
/** A shape after one of its grips is dragged to p. */
export function reshape(s: Shape, key: string, p: Point, square = false): Shape {
  if (s.tool === "zone") {
    const b = box(s),
      fixed: Point = [key.includes("w") ? b.x + b.w : b.x, key.includes("n") ? b.y + b.h : b.y];
    return { ...s, points: [round(fixed), round(boxCorner(fixed, p, square))] };
  }
  if (s.tool === "cone") {
    const a = arc(s);
    if (key === "spread") {
      let off = Math.abs(bearing(a.center, p) - a.heading);
      if (off > 180) off = 360 - off;
      return { ...s, spread: Math.max(10, Math.min(180, Math.round(off * 2))) };
    }
    const range = Math.max(40, Math.min(600, dist(a.center, p)));
    return { ...s, points: [a.center, round(along(a.center, bearing(a.center, p), range))] };
  }
  if (s.tool === "ship") return { ...s, heading: Math.round(bearing(s.points[0], p)) };
  if (key === "start") return { ...s, points: [round(p), s.points[1]] };
  if (key === "end") return { ...s, points: [s.points[0], round(p)] };
  return s;
}
/** Turns a firing arc toward p without changing its range. */
export function aim(s: Shape, p: Point): Shape {
  const a = arc(s);
  return dist(a.center, p) < 4 ? s : { ...s, points: [a.center, round(along(a.center, bearing(a.center, p), a.range))] };
}
/** What gets stored for a finished freehand path: the same line in fewer, rounded points. */
export const tidy = (pts: Point[]): Point[] => (pts.length < 3 ? pts : resample(pts, GAP)).map(round);

// ---- Wind ----
// Points of sail by angle off the wind. Speed is a rough fraction of best speed.
export const TIERS = [
  { key: "irons", label: "In irons", min: 0, max: 45, speed: 0.05, color: "#dc4b45" },
  { key: "close", label: "Close-hauled", min: 45, max: 70, speed: 0.45, color: "#e0843f" },
  { key: "beam", label: "Beam reach", min: 70, max: 100, speed: 0.8, color: "#e1bf43" },
  { key: "broad", label: "Broad reach", min: 100, max: 155, speed: 1, color: "#53b96e" },
  { key: "run", label: "Running", min: 155, max: 181, speed: 0.85, color: "#4f8edb" },
] as const;
/** wind = the direction the wind blows toward. */
export function pointOfSail(heading: number, wind: number) {
  let diff = Math.abs(norm360(heading) - norm360(wind + 180));
  if (diff > 180) diff = 360 - diff;
  return { ...(TIERS.find((t) => diff >= t.min && diff < t.max) ?? TIERS[TIERS.length - 1]), diff };
}
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const compassName = (deg: number) => COMPASS[Math.round(norm360(deg) / 22.5) % 16];
/** Which side's ship markers sit further upwind. Enemy markers are the ones labeled Enemy. */
export function weatherGauge(shapes: Shape[], wind: number): { holder: "friendly" | "enemy" | "even" | null; text: string } {
  const up = norm360(wind + 180) * D2R;
  const side = (enemy: boolean) => {
    const s = shapes.filter((x) => x.tool === "ship" && (groupOf(x) === "Enemy") === enemy);
    return s.length
      ? s.reduce((n, x) => n + x.points[0][0] * Math.sin(up) - x.points[0][1] * Math.cos(up), 0) / s.length
      : null;
  };
  const f = side(false),
    e = side(true);
  if (f == null || e == null) return { holder: null, text: "Place friendly and enemy ships to see who holds the weather gauge." };
  if (Math.abs(f - e) < 15) return { holder: "even", text: "Neither side holds the weather gauge." };
  return f > e
    ? { holder: "friendly", text: "We hold the weather gauge." }
    : { holder: "enemy", text: "The enemy holds the weather gauge." };
}

// ---- Reading saved plans ----
const TOOLS: ShapeTool[] = ["ship", "arrow", "line", "dots", "zone", "cone", "tower"];
const okPoint = (p: unknown): p is Point =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
export function readShapes(raw: unknown): Shape[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 2000)
    .filter((s) => s && typeof s === "object" && TOOLS.includes(s.tool) && Array.isArray(s.points) && s.points.length && s.points.every(okPoint))
    .map((s) => ({
      ...s,
      id: String(s.id ?? rid()),
      color: String(s.color ?? "#53b96e"),
      width: Number(s.width) || 4,
      label: String(s.label ?? ""),
      layer: String(s.layer ?? "Mainline"),
    }));
}
const SQUADRON_COLORS = ["#4f8edb", "#53b96e", "#e1bf43", "#9a68d8", "#4fc4bd", "#dc4b45", "#e0843f", "#d96aa0", "#9aabbd", "#b3b85f"];
/**
 * Opens a plan saved by any version. Plans made before December 2026 kept squadrons, arcs, zones and
 * towers in a separate list; those become ordinary shapes, so nothing drawn is lost.
 */
export function readPlan(drawing: unknown, tactics: unknown): { shapes: Shape[]; wind: number } {
  const t = (tactics && typeof tactics === "object" ? tactics : {}) as Record<string, any>,
    list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []),
    old: Shape[] = [];
  const base = (o: any, tool: ShapeTool, color: string, layer: Group): Omit<Shape, "points"> => ({
    id: String(o.id ?? rid()),
    tool,
    color,
    width: 4,
    label: String(o.label ?? ""),
    layer,
  });
  for (const z of list(t.zones)) {
    const r = Number(z.radius) || 80;
    old.push({ ...base(z, "zone", "#dc4b45", "Enemy"), points: [[z.x - r, z.y - r], [z.x + r, z.y + r]] });
  }
  for (const c of list(t.cones))
    old.push({
      ...base(c, "cone", "#e1bf43", "Mainline"),
      points: [[c.x, c.y], round(along([c.x, c.y], Number(c.heading) || 0, Number(c.range) || ARC_RANGE))],
      spread: Number(c.width) || ARC_SPREAD,
    });
  for (const q of list(t.squadrons))
    list(q.ships).forEach((s, i) => {
      const group = q.side === "enemy" ? "Enemy" : (GROUPS.find((g) => g.name === q.name)?.name ?? "Mainline");
      old.push({
        ...base(s, "ship", SQUADRON_COLORS[Number(q.color) % 10] ?? "#53b96e", group),
        label: i === 0 ? String(q.name ?? "") : "",
        points: [[s.x, s.y]],
        heading: Number(s.heading) || 0,
        size: s.type === "siege" ? "siege" : s.type === "skirmish" ? "small" : "line",
      });
    });
  for (const w of list(t.towers))
    old.push({ ...base(w, "tower", "#e1bf43", "Mainline"), points: [[w.x, w.y]], number: Number(w.number) || 1 });
  const wind = Number(t.wind);
  return {
    shapes: [...readShapes(old), ...readShapes(drawing)],
    wind: t.wind != null && Number.isFinite(wind) ? norm360(wind) : 90,
  };
}

// ---- Undo and redo ----
export type History<T> = { past: T[]; future: T[]; tag: string | null; at: number };
export const noHistory = <T,>(): History<T> => ({ past: [], future: [], tag: null, at: 0 });
/**
 * Records a change. Changes with the same tag that follow each other quickly, like dragging a slider,
 * count as one step; "merge" folds a change into the last step whatever the time.
 */
export function remember<T>(h: History<T>, before: T, tag: string | null, now: number, merge = false): History<T> {
  if ((merge && h.past.length) || (tag && tag === h.tag && now - h.at < 800)) return { ...h, future: [], tag, at: now };
  return { past: [...h.past.slice(-99), before], future: [], tag, at: now };
}
export function stepBack<T>(h: History<T>, now: T): { history: History<T>; value: T } | null {
  if (!h.past.length) return null;
  return {
    history: { past: h.past.slice(0, -1), future: [now, ...h.future], tag: null, at: 0 },
    value: h.past[h.past.length - 1],
  };
}
export function stepForward<T>(h: History<T>, now: T): { history: History<T>; value: T } | null {
  if (!h.future.length) return null;
  return { history: { past: [...h.past, now], future: h.future.slice(1), tag: null, at: 0 }, value: h.future[0] };
}
