"use client";
// Where drawing happens: one set of pointer rules, used on the port map and on top of a video.
import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import CommandIcon from "../CommandIcon";
import ReplayCopy, { replayId } from "../ReplayCopy";
import { DIAL, Marks, WindDial } from "./Marks";
import {
  ARC_RANGE,
  ARC_SPREAD,
  H,
  W,
  aim,
  along,
  bearing,
  boxCorner,
  dist,
  groupOf,
  handles,
  moveShape,
  norm360,
  pathLength,
  pick,
  reshape,
  rid,
  tidy,
  touched,
  type Group,
  type LineMode,
  type Point,
  type Shape,
  type ShapeTool,
  type ShipSize,
  type Tool,
} from "./drawing";

export type Pen = {
  tool: Tool;
  color: string;
  width: number;
  group: Group;
  ship: ShipSize;
  heading: number;
  line: LineMode;
};
/** merge: part of the step before it, for undo. tag: joins quick repeats of the same change. */
export type Change = (shapes: Shape[], how?: { tag?: string; merge?: boolean }) => void;
type Layer = {
  shapes: Shape[];
  onShapes: Change;
  pen: Pen;
  onPen: (p: Partial<Pen>) => void;
  hidden: Set<Group>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Escape was pressed or the tool changed: stop whatever is half done. */
  stop: number;
};
type Doing =
  | { kind: "path" | "zone" | "place"; from: Point }
  | { kind: "move"; from: Point; shape: Shape }
  | { kind: "grip"; key: string; shape: Shape }
  | { kind: "erase"; last: Point; gone: Set<string>; moved: boolean }
  | { kind: "aim"; from: Point; shape: Shape; held: boolean };

function useDrawing(w: number, h: number, l: Layer) {
  const svgRef = useRef<SVGSVGElement | null>(null),
    doing = useRef<Doing | null>(null);
  const [draft, setDraft] = useState<Shape | null>(null),
    [live, setLive] = useState<Shape[] | null>(null),
    [cursor, setCursor] = useState<Point | null>(null),
    [over, setOver] = useState(false),
    [unit, setUnit] = useState(1);
  const now = useRef<{ draft: Shape | null; live: Shape[] | null }>({ draft: null, live: null });
  const show = (d: Shape | null, v: Shape[] | null) => {
    now.current = { draft: d, live: v };
    setDraft(d);
    setLive(v);
  };
  const visible = l.shapes.filter((s) => !l.hidden.has(groupOf(s)));

  // One screen pixel in map units, so grips and reach stay the same size at any zoom.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setUnit(w / (el.getBoundingClientRect().width || w)));
    seen.observe(el);
    return () => seen.disconnect();
  }, [w]);
  const finish = () => {
    const v = now.current.live;
    if (doing.current?.kind === "aim" && v) l.onShapes(v, { merge: true });
    doing.current = null;
    show(null, null);
  };
  useEffect(() => {
    finish();
    setCursor(null);
    setOver(false);
  }, [l.stop, l.pen.tool]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [Math.max(0, Math.min(w, p.x)), Math.max(0, Math.min(h, p.y))];
  };
  const fresh = (tool: ShapeTool, points: Point[], more: Partial<Shape> = {}): Shape => ({
    id: rid(),
    tool,
    points,
    color: l.pen.color,
    width: l.pen.width,
    label: tool === "zone" || tool === "cone" || tool === "tower" ? "" : l.pen.group,
    layer: l.pen.group,
    ...more,
  });
  const chosen = visible.find((s) => s.id === l.selected) ?? null;
  const swap = (s: Shape) => l.shapes.map((x) => (x.id === s.id ? s : x));

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (doing.current && doing.current.kind !== "aim")) return;
    const p = at(e),
      reach = (e.pointerType === "touch" ? 18 : 10) * unit,
      t = l.pen.tool;
    // The second click sets the direction of the arc that was just dropped.
    if (doing.current?.kind === "aim") {
      show(null, swap(aim(doing.current.shape, p)));
      return finish();
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (t === "select") {
      const grip = chosen && handles(chosen).find((g) => dist(g.at, p) <= reach * 1.3);
      if (chosen && grip) return void (doing.current = { kind: "grip", key: grip.key, shape: chosen });
      const s = pick(visible, p, reach);
      l.onSelect(s?.id ?? null);
      if (s) doing.current = { kind: "move", from: p, shape: s };
      return;
    }
    if (t === "eraser") {
      const gone = touched(visible, p, p, reach * 1.1);
      doing.current = { kind: "erase", last: p, gone, moved: false };
      show(null, l.shapes.filter((s) => !gone.has(s.id)));
      return;
    }
    if (t === "cone") {
      const s = fresh("cone", [p, along(p, l.pen.heading, ARC_RANGE)], { spread: ARC_SPREAD });
      l.onShapes([...l.shapes, s]);
      doing.current = { kind: "aim", from: p, shape: s, held: true };
      return;
    }
    if (t === "zone") {
      doing.current = { kind: "zone", from: p };
      return show(fresh("zone", [p, p]), null);
    }
    if (t === "ship" || t === "tower") {
      doing.current = { kind: "place", from: p };
      const last = l.shapes.reduce((n, s) => (s.tool === "tower" ? Math.max(n, s.number ?? 0) : n), 0);
      return show(
        fresh(t, [p], t === "ship" ? { size: l.pen.ship, heading: l.pen.heading } : { number: last + 1 }),
        null,
      );
    }
    doing.current = { kind: "path", from: p };
    show(fresh(t, [p]), null);
  };

  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = at(e),
      d = doing.current,
      cur = now.current;
    if (l.pen.tool === "eraser") setCursor(p);
    if (!d) {
      if (l.pen.tool === "select" && e.pointerType !== "touch") {
        const reach = 10 * unit;
        setOver(Boolean((chosen && handles(chosen).some((g) => dist(g.at, p) <= reach * 1.3)) || pick(visible, p, reach)));
      }
      return;
    }
    if (d.kind === "aim") return show(null, swap(aim(d.shape, p)));
    if (d.kind === "move") {
      if (!cur.live && dist(d.from, p) < 3 * unit) return;
      return show(null, swap(moveShape(d.shape, p[0] - d.from[0], p[1] - d.from[1], w, h)));
    }
    if (d.kind === "grip") return show(null, swap(reshape(d.shape, d.key, p, e.shiftKey)));
    if (d.kind === "erase") {
      if (dist(d.last, p) > 1) d.moved = true;
      for (const id of touched(visible, d.last, p, 11 * unit)) d.gone.add(id);
      d.last = p;
      return show(null, l.shapes.filter((s) => !d.gone.has(s.id)));
    }
    const s = cur.draft;
    if (!s) return;
    if (d.kind === "zone") return show({ ...s, points: [d.from, boxCorner(d.from, p, e.shiftKey)] }, null);
    if (d.kind === "place") {
      if (s.tool === "ship" && dist(d.from, p) > 14 * unit)
        show({ ...s, heading: Math.round(bearing(d.from, p)) }, null);
      return;
    }
    if ((s.tool === "line" && l.pen.line === "straight") || e.shiftKey) return show({ ...s, points: [d.from, p] }, null);
    // Browsers bundle fast movement; reading every step keeps quick strokes true to the hand.
    const steps = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const points = s.points.slice();
    for (const q of steps.length ? steps.map(at) : [p]) if (dist(points[points.length - 1], q) > 2.5) points.push(q);
    if (points.length !== s.points.length) show({ ...s, points }, null);
  };

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = doing.current,
      cur = now.current;
    if (!d) return;
    if (d.kind === "aim") {
      // Pressed and dragged: letting go sets the direction. A plain click keeps turning until the next one.
      if (d.held && dist(d.from, at(e)) > 14 * unit) finish();
      else d.held = false;
      return;
    }
    if (d.kind === "erase" && !d.gone.size && !d.moved) {
      // A plain click inside a zone or arc removes it; dragging through one does not.
      const s = pick(visible, d.last, 0);
      if (s) d.gone.add(s.id);
      if (s) show(null, l.shapes.filter((x) => x.id !== s.id));
    }
    if (now.current.live && (d.kind !== "erase" || d.gone.size)) l.onShapes(now.current.live);
    let s = cur.draft;
    if (s) {
      if (d.kind === "zone") {
        const [a, b] = s.points;
        // A click without a drag still gives a zone of a useful size.
        if (dist(a, b) < 12 * unit) s = moveShape({ ...s, points: [[a[0] - 70, a[1] - 70], [a[0] + 70, a[1] + 70]] }, 0, 0, w, h);
      } else if (d.kind === "path") {
        if (pathLength(s.points) < 8 * unit) s = null;
        else s = { ...s, points: tidy(s.points) };
      }
      if (s) l.onShapes([...l.shapes, s]);
      if (s?.tool === "ship" && s.heading !== l.pen.heading) l.onPen({ heading: s.heading });
    }
    doing.current = null;
    show(null, null);
  };
  const cancel = () => {
    if (doing.current?.kind === "aim") return;
    doing.current = null;
    show(null, null);
  };

  const shown = live ?? l.shapes,
    sel = l.pen.tool === "select" ? shown.find((s) => s.id === l.selected && !l.hidden.has(groupOf(s))) : null;
  const layer = (
    <>
      <Marks shapes={draft ? [...shown, draft] : shown} hidden={l.hidden} />
      {sel && <Outline s={sel} unit={unit} />}
      {l.pen.tool === "eraser" && cursor && (
        <circle className="psNoExport" cx={cursor[0]} cy={cursor[1]} r={11 * unit} fill="rgba(255,255,255,.18)" stroke="#fff" strokeWidth={1.5 * unit} style={{ pointerEvents: "none" }} />
      )}
    </>
  );
  return {
    svgRef: svgRef as RefObject<SVGSVGElement>,
    at,
    layer,
    props: {
      className: `psInk psInk-${l.pen.tool} ${over ? "over" : ""}`,
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: up,
      onPointerCancel: cancel,
      onPointerLeave: () => setCursor(null),
    },
  };
}

/** The selected shape's grips. */
function Outline({ s, unit }: { s: Shape; unit: number }) {
  const grips = handles(s),
    c = s.points[0];
  const xs = s.points.map((p) => p[0]),
    ys = s.points.map((p) => p[1]),
    pad = 10 + s.width;
  return (
    <g className="psNoExport" style={{ pointerEvents: "none" }}>
      {s.tool === "ship" || s.tool === "tower" ? (
        <circle cx={c[0]} cy={c[1]} r={s.tool === "tower" ? 27 : (grips[0] ? dist(c, grips[0].at) : 40) - 12} fill="none" stroke="#fff" strokeWidth={1.5 * unit} strokeDasharray="5 5" />
      ) : grips.length === 0 ? (
        <rect x={Math.min(...xs) - pad} y={Math.min(...ys) - pad} width={Math.max(...xs) - Math.min(...xs) + pad * 2} height={Math.max(...ys) - Math.min(...ys) + pad * 2} rx="6" fill="none" stroke="#fff" strokeWidth={1.5 * unit} strokeDasharray="5 5" />
      ) : null}
      {grips.map((g) => (
        <circle key={g.key} cx={g.at[0]} cy={g.at[1]} r={6.5 * unit} fill="#fff" stroke="#080909" strokeWidth={2 * unit} />
      ))}
    </g>
  );
}

export type SurfaceProps = Layer & { wind?: number; onWind?: (deg: number) => void };

/** The port map with its drawings and the wind dial. */
export function MapSurface({ mapUrl, port, wind, onWind, ...l }: SurfaceProps & { mapUrl: string | null; port?: string }) {
  const d = useDrawing(W, H, l);
  const [zoom, setZoom] = useState(1);
  const zoomNow = useRef(1);
  zoomNow.current = zoom;
  const scroller = useRef<HTMLDivElement | null>(null),
    pan = useRef<{ x: number; y: number; id: number } | null>(null),
    turning = useRef(false);
  const step = (by: number) => setZoom((z) => Math.max(1, Math.min(4, Math.round((z + by) * 4) / 4)));
  // Ctrl and the wheel, or a trackpad pinch, zooms around the pointer.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z = zoomNow.current,
        next = Math.max(1, Math.min(4, z * Math.exp(-e.deltaY / 300))),
        r = el.getBoundingClientRect(),
        x = e.clientX - r.left,
        y = e.clientY - r.top;
      const to = { left: ((el.scrollLeft + x) * next) / z - x, top: ((el.scrollTop + y) * next) / z - y };
      setZoom(next);
      requestAnimationFrame(() => el.scrollTo(to));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const turn = (e: ReactPointerEvent) => {
    const p = d.at(e);
    onWind?.(norm360(Math.round(bearing([DIAL.x, DIAL.y], p) / 5) * 5));
  };
  return (
    <div className="psCanvas">
      <div className="psZoom">
        <button type="button" aria-label="Zoom out" onClick={() => step(-0.25)} disabled={zoom <= 1}>
          −
        </button>
        <button type="button" title="Fit the whole map" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => step(0.25)} disabled={zoom >= 4}>
          +
        </button>
      </div>
      <div
        className="psScroll"
        ref={scroller}
        onPointerDown={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          pan.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const v = pan.current;
          if (!v || v.id !== e.pointerId) return;
          e.currentTarget.scrollBy(v.x - e.clientX, v.y - e.clientY);
          pan.current = { ...v, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => (pan.current = null)}
        onPointerCancel={() => (pan.current = null)}
      >
        <svg
          ref={d.svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Tactical drawing surface"
          style={{ ["--zoom" as string]: zoom }}
          {...d.props}
        >
          {mapUrl ? (
            <image href={mapUrl} width={W} height={H} preserveAspectRatio="xMidYMid meet" />
          ) : (
            <Grid port={port} />
          )}
          {wind != null && (
            <g
              onPointerMove={(e) => turning.current && turn(e)}
              onPointerUp={() => (turning.current = false)}
              onPointerCancel={() => (turning.current = false)}
            >
              <WindDial
                wind={wind}
                onPointerDown={
                  l.pen.tool === "select" && onWind
                    ? (e) => {
                        e.stopPropagation();
                        (e.currentTarget as Element).setPointerCapture(e.pointerId);
                        turning.current = true;
                        turn(e);
                      }
                    : undefined
                }
              />
            </g>
          )}
          {d.layer}
        </svg>
      </div>
    </div>
  );
}

function Grid({ port }: { port?: string }) {
  return (
    <>
      <defs>
        <pattern id="psGrid" width="50" height="50" patternUnits="userSpaceOnUse">
          <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#2c3a44" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="#14202a" />
      <rect width={W} height={H} fill="url(#psGrid)" />
      <circle cx={W / 2} cy={H / 2} r="330" fill="none" stroke="#5d8f63" strokeWidth="2" strokeDasharray="10 12" />
      <text x={W / 2} y={H - 58} textAnchor="middle" fill="#c7d0d8" fontSize="26" fontWeight="700">
        {port}
      </text>
      <text x={W / 2} y={H - 30} textAnchor="middle" fill="#8b98a3" fontSize="17">
        No map picture for this port yet
      </text>
    </>
  );
}

const isYoutube = (url: string) => /youtu\.be|youtube\.com/i.test(url);
function youtubeId(url: string) {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1).split("/")[0] || null;
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    return u.pathname.match(/\/(?:embed|shorts)\/([^/?]+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** A video with the same drawing tools on top of it. */
export function VideoSurface({ url, ...l }: Layer & { url: string }) {
  const native = Boolean(url) && !isYoutube(url),
    clip = replayId(url),
    yid = youtubeId(url);
  const d = useDrawing(1200, 675, l);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [round, setRound] = useState(0),
    [step, setStep] = useState(5),
    [time, setTime] = useState(0),
    [duration, setDuration] = useState(0),
    [paused, setPaused] = useState(true),
    [drawing, setDrawing] = useState(true);
  const seek = (delta: number) => {
    const v = videoRef.current;
    if (v) v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + delta));
  };
  return (
    <div className="prVideoBlock">
      <div className="prVideoStage">
        {native ? (
          <video
            key={round}
            ref={videoRef}
            src={clip ? `/replay/${clip}/video.mp4` : url}
            preload="metadata"
            controls={!drawing}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
          />
        ) : yid ? (
          <iframe
            src={`https://www.youtube.com/embed/${yid}?enablejsapi=1&rel=0`}
            title="Review video"
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <div className="prVideoEmpty">
            <CommandIcon name="activity" size={44} />
            <b>Add a Misfit Replay, YouTube or video file link</b>
          </div>
        )}
        <svg
          ref={d.svgRef}
          viewBox="0 0 1200 675"
          {...d.props}
          className={`prVideoOverlay ${d.props.className}`}
          style={{ pointerEvents: drawing ? "auto" : "none" }}
        >
          {d.layer}
        </svg>
      </div>
      {clip && <ReplayCopy key={clip} id={clip} onReady={() => setRound((n) => n + 1)} />}
      <div className="prPlayback">
        {native && (
          <>
            <button
              type="button"
              onClick={() => {
                const v = videoRef.current;
                if (v) v.paused ? void v.play() : v.pause();
              }}
            >
              {paused ? "Play" : "Pause"}
            </button>
            <button type="button" aria-label={`Back ${step} seconds`} onClick={() => seek(-step)}>
              −{step}s
            </button>
            <select aria-label="Seconds per jump" value={step} onChange={(e) => setStep(Number(e.target.value))}>
              {[1, 2, 3, 5, 10].map((x) => (
                <option key={x} value={x}>
                  {x}s step
                </option>
              ))}
            </select>
            <button type="button" aria-label={`Forward ${step} seconds`} onClick={() => seek(step)}>
              +{step}s
            </button>
            <input
              aria-label="Video position"
              type="range"
              min="0"
              max={Math.max(duration, 1)}
              step="0.05"
              value={Math.min(time, Math.max(duration, 1))}
              onChange={(e) => {
                const v = videoRef.current,
                  n = Number(e.target.value);
                if (v) v.currentTime = n;
                setTime(n);
              }}
            />
            <span>
              {clock(time)} / {clock(duration)}
            </span>
          </>
        )}
        <button type="button" className="prDrawSwitch" aria-pressed={drawing} onClick={() => setDrawing((v) => !v)}>
          {drawing ? "Drawing on" : "Drawing off"}
        </button>
        {yid && <small>Turn drawing off to use the YouTube controls.</small>}
      </div>
    </div>
  );
}
