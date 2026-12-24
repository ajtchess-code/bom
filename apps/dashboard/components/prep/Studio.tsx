"use client";
// The drawing workspace shared by Battle Prep, VOD Review and the public planner: tools on the left,
// the map (and video) in the middle, settings on the right. It looks the same in full screen, only bigger.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ShipGlyph } from "./Marks";
import { MapSurface, VideoSurface, type Change, type Pen } from "./Surface";
import {
  COLORS,
  GROUPS,
  SHIPS,
  SHIP_SIZES,
  TIERS,
  WIDTHS,
  arc,
  compassName,
  groupOf,
  moveShape,
  noHistory,
  norm360,
  pointOfSail,
  remember,
  reshape,
  along,
  stepBack,
  stepForward,
  weatherGauge,
  type Group,
  type History,
  type LineMode,
  type Shape,
  type ShipSize,
  type Tool,
} from "./drawing";

export type Board = { drawing: Shape[]; map: Shape[]; wind: number };
export const emptyBoard = (): Board => ({ drawing: [], map: [], wind: 90 });

const TOOLS: { tool: Tool; key: string; name: string; hint: string; icon: string }[] = [
  { tool: "select", key: "V", name: "Select", hint: "Click something to select it, then drag to move it. Delete removes it.", icon: "M5 3l13 8-5.6 1.4L10 18z" },
  { tool: "ship", key: "M", name: "Marker", hint: "Click to place a ship. Drag as you place it to turn it.", icon: "M4 15h16l-2.5 4h-11zM11 4v9M11 4l6 8h-6M9.5 7L6 12h3.5" },
  { tool: "arrow", key: "A", name: "Arrow", hint: "Drag to draw an arrow. Hold Shift for a straight one.", icon: "M4 19C6 11 11 7 19 6M13.5 3.5L19 6l-3.2 5" },
  { tool: "line", key: "L", name: "Line", hint: "Drag to draw a line.", icon: "M4 18c4-9 7 2 9-5s4-6 7-7" },
  { tool: "dots", key: "D", name: "Dots", hint: "Drag to draw a dotted path.", icon: "M4 19h.01M8 15h.01M12 12h.01M16 8.500h.01M20 5h.01" },
  { tool: "zone", key: "Z", name: "Zone", hint: "Drag a box over the denial zone. Hold Shift for a perfect square.", icon: "M4 4h4M11 4h3M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4M4 7V4" },
  { tool: "cone", key: "C", name: "Arc", hint: "Click to drop a firing arc, move the mouse to aim it, then click again.", icon: "M12 20L4.500 7a15 15 0 0 1 15 0z" },
  { tool: "tower", key: "T", name: "Tower", hint: "Click to place the next numbered tower.", icon: "M7 20l1-10H6V4h3v2.500h1.700V4h2.600v2.500H15V4h3v6h-2l1 10z" },
  { tool: "eraser", key: "E", name: "Eraser", hint: "Click and drag over anything to erase it.", icon: "M9 19h11M4.500 14.500L14 5l5.500 5.500L11 19H8z" },
];

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={d.includes("h.01") ? 3.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A tool with choices of its own. They open beside it on hover, on keyboard focus and on a second tap. */
function ToolWithMenu({ button, menu, label }: { button: ReactNode; menu: (close: () => void) => ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false),
    [place, setPlace] = useState<{ left: number; top: number; down: boolean } | null>(null);
  const wait = (fn: () => void, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(fn, ms);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    // On narrow screens the tools run across the top, so the choices open downward.
    const down = window.matchMedia("(max-width: 760px)").matches;
    setPlace(
      down
        ? { left: Math.max(8, Math.min(window.innerWidth - 268, r.left)), top: r.bottom + 6, down }
        : { left: r.right + 8, top: Math.min(window.innerHeight - 290, Math.max(8, r.top - 6)), down },
    );
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.(".psMenu") && !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", away, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", away, true);
    };
  }, [open]);
  const root = ref.current?.closest(".prWorkspaceRoot") ?? null;
  const keep = {
    onPointerEnter: (e: React.PointerEvent) => e.pointerType !== "touch" && wait(show, 90),
    onPointerLeave: (e: React.PointerEvent) => e.pointerType !== "touch" && wait(() => setOpen(false), 220),
  };
  return (
    <div
      ref={ref}
      className="psHasMenu"
      {...keep}
      onClick={() => !open && show()}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          show();
          requestAnimationFrame(() => root?.querySelector<HTMLElement>(".psMenu button")?.focus());
        }
      }}
    >
      {button}
      {root &&
        place &&
        (createPortal(
          <div className={`psMenu ${open ? "open" : ""} ${place.down ? "down" : ""}`} style={{ left: place.left, top: place.top }} role="group" aria-label={label} inert={!open} {...keep}>
            {menu(() => setOpen(false))}
          </div>,
          root,
        ) as ReactNode)}
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, suffix = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (v: number) => void }) {
  return (
    <label className="psSlider">
      <span>
        {label}
        <b>
          {Math.round(value)}
          {suffix}
        </b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Keeps the undo and redo steps of the open plan. They start over when another plan is opened. */
function useUndo(planId: string, board: Board, onBoard: (b: Board) => void) {
  const now = useRef(board);
  now.current = board;
  const [history, setHistory] = useState<{ id: string; h: History<Board> }>({ id: planId, h: noHistory() });
  const h = history.id === planId ? history.h : noHistory<Board>();
  const steps = useRef(h);
  steps.current = h;
  const put = (next: History<Board>, value: Board) => {
    steps.current = next;
    now.current = value;
    setHistory({ id: planId, h: next });
    onBoard(value);
  };
  return {
    change: (patch: Partial<Board>, how: { tag?: string; merge?: boolean } = {}) =>
      put(remember(steps.current, now.current, how.tag ?? null, Date.now(), how.merge), { ...now.current, ...patch }),
    undo: () => {
      const r = stepBack(steps.current, now.current);
      if (r) put(r.history, r.value);
    },
    redo: () => {
      const r = stepForward(steps.current, now.current);
      if (r) put(r.history, r.value);
    },
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}

const PEN = "bom:prep-pen";
function savedPen(): Partial<Pen> & { colors?: Partial<Record<Group, string>> } {
  try {
    const v = JSON.parse(localStorage.getItem(PEN) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function Studio({
  planId,
  board,
  onBoard,
  mapUrl,
  port,
  video,
  fullscreen,
  onFullscreen,
  lead,
  actions,
}: {
  planId: string;
  board: Board;
  onBoard: (b: Board) => void;
  mapUrl: string | null;
  port?: string;
  /** Set for a VOD review: the video to draw on, shown next to the map. */
  video?: { url: string; below?: ReactNode };
  fullscreen: boolean;
  onFullscreen: () => void;
  /** The plan's name and port, and its save buttons. In full screen they move into the top bar. */
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  const [pen, setPen] = useState<Pen>({ tool: "arrow", color: GROUPS[0].color, width: 4, group: "Mainline", ship: "frigate", heading: 0, line: "free" }),
    [colors, setColors] = useState<Partial<Record<Group, string>>>({}),
    [hidden, setHidden] = useState<Set<Group>>(new Set()),
    [selected, setSelected] = useState<{ on: "drawing" | "map"; id: string } | null>(null),
    [stop, setStop] = useState(0),
    [panel, setPanel] = useState(true),
    [view, setView] = useState<"both" | "video" | "map">("both");
  const undo = useUndo(planId, board, onBoard);
  useEffect(() => {
    const v = savedPen(),
      group = GROUPS.find((g) => g.name === v.group)?.name ?? "Mainline",
      kept = v.colors ?? {};
    setColors(kept);
    setPen((p) => ({
      ...p,
      group,
      color: kept[group] ?? GROUPS.find((g) => g.name === group)!.color,
      width: WIDTHS.includes(Number(v.width)) ? Number(v.width) : p.width,
      ship: SHIP_SIZES.includes(v.ship as ShipSize) ? (v.ship as ShipSize) : p.ship,
      line: v.line === "straight" ? "straight" : "free",
    }));
  }, []);
  useEffect(() => setSelected(null), [planId]);
  const keepPen = (p: Pen, c: typeof colors) => {
    try {
      localStorage.setItem(PEN, JSON.stringify({ group: p.group, width: p.width, ship: p.ship, line: p.line, colors: c }));
    } catch {}
  };
  const patchPen = (patch: Partial<Pen>, c = colors) => {
    const next = { ...pen, ...patch };
    setPen(next);
    setColors(c);
    keepPen(next, c);
  };

  const chosen = selected ? (board[selected.on].find((s) => s.id === selected.id) ?? null) : null;
  const edit = (patch: Partial<Shape> | ((s: Shape) => Shape), tag: string) => {
    if (!selected || !chosen) return;
    const next = typeof patch === "function" ? patch(chosen) : { ...chosen, ...patch };
    undo.change({ [selected.on]: board[selected.on].map((s) => (s.id === chosen.id ? next : s)) }, { tag: `${tag}:${chosen.id}` });
  };
  const removeChosen = () => {
    if (!selected || !chosen) return;
    undo.change({ [selected.on]: board[selected.on].filter((s) => s.id !== chosen.id) });
    setSelected(null);
  };
  const pickTool = useCallback((tool: Tool) => {
    setPen((p) => ({ ...p, tool }));
    if (tool !== "select") setSelected(null);
  }, []);
  // The label buttons, colors and widths act on the selected shape, or on what is drawn next.
  const pickGroup = (group: Group) => {
    const color = colors[group] ?? GROUPS.find((g) => g.name === group)!.color;
    setHidden((h) => new Set([...h].filter((x) => x !== group)));
    if (chosen)
      edit((s) => ({ ...s, layer: group, color, label: !s.label || GROUPS.some((g) => g.name === s.label) ? (s.label ? group : "") : s.label }), "group");
    patchPen({ group, color });
  };
  const pickColor = (color: string) => {
    if (chosen) return edit({ color }, "color");
    patchPen({ color }, { ...colors, [pen.group]: color });
  };
  const pickWidth = (width: number) => (chosen ? edit({ width }, "width") : patchPen({ width }));

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (el?.closest("input:not([type=range]), textarea, select, [contenteditable=true], [role=dialog]")) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")) {
      e.preventDefault();
      if (k === "y" || e.shiftKey) undo.redo();
      else undo.undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      setStop((n) => n + 1);
      setSelected(null);
      return;
    }
    if (chosen && (e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      return removeChosen();
    }
    const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (chosen && nudge && !el?.closest("input, button")) {
      e.preventDefault();
      const by = e.shiftKey ? 20 : 4;
      return edit((s) => moveShape(s, nudge[0] * by, nudge[1] * by), "nudge");
    }
    const g = GROUPS[Number(e.key) - 1];
    if (g) return pickGroup(g.name);
    const t = TOOLS.find((x) => x.key.toLowerCase() === k);
    if (t) pickTool(t.tool);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const layer = (on: "drawing" | "map") => ({
    shapes: board[on],
    onShapes: ((shapes, how) => undo.change({ [on]: shapes }, how)) as Change,
    pen,
    onPen: patchPen,
    hidden,
    selected: selected?.on === on ? selected.id : null,
    onSelect: (id: string | null) => setSelected(id ? { on, id } : null),
    stop,
  });
  // A prep keeps its map drawings in "drawing"; a review uses that for the video and "map" for the map.
  const mapLayer = video ? "map" : "drawing";
  const tool = TOOLS.find((t) => t.tool === pen.tool)!;
  const hint = pen.tool === "line" && pen.line === "straight" ? "Press at the start, drag to the end and let go for a straight line." : tool.hint;

  const toolButton = (t: (typeof TOOLS)[number], more = false) => (
    <button key={t.tool} type="button" className={`psTool ${pen.tool === t.tool ? "active" : ""}`} aria-pressed={pen.tool === t.tool} aria-haspopup={more || undefined} title={more ? undefined : `${t.name} (${t.key})`} onClick={() => pickTool(t.tool)}>
      {t.tool === "ship" ? <ShipIcon size={pen.ship} color="currentColor" /> : <Icon d={t.tool === "line" && pen.line === "straight" ? "M4 19L20 5" : t.icon} />}
      <span>{t.name}</span>
      {more && <i aria-hidden="true" />}
    </button>
  );
  const penNow = chosen ? { color: chosen.color, width: chosen.width, group: groupOf(chosen) } : pen;
  const total = board.drawing.length + board.map.length;
  const ships = board[mapLayer].filter((s) => s.tool === "ship").length;

  return (
    <div className={`psStudio ${panel ? "" : "psNoPanel"}`}>
      <div className="psBar">
        {fullscreen && lead && <div className="psLead">{lead}</div>}
        <div className="psSteps" role="group" aria-label="Undo and redo">
          <button type="button" onClick={undo.undo} disabled={!undo.canUndo} title="Undo (Ctrl+Z)">
            <Icon d="M8 5L4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11h-3" />
            Undo
          </button>
          <button type="button" onClick={undo.redo} disabled={!undo.canRedo} title="Redo (Ctrl+Y)">
            <Icon d="M16 5l4 4-4 4M20 9H10a5.500 5.500 0 0 0 0 11h3" />
            Redo
          </button>
        </div>
        <p className="psHint" role="status">
          {hint}
        </p>
        <div className="psBarEnd">
          {video && (
            <div className="psView" role="group" aria-label="Show">
              {(["video", "both", "map"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                  {v === "video" ? "Video" : v === "map" ? "Map" : "Both"}
                </button>
              ))}
            </div>
          )}
          {fullscreen && actions}
          <button type="button" onClick={() => setPanel((v) => !v)} aria-pressed={panel} title={panel ? "Hide the settings panel" : "Show the settings panel"}>
            Settings
          </button>
          <button type="button" onClick={onFullscreen} aria-pressed={fullscreen}>
            {fullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      </div>

      <div className="psRail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
        {TOOLS.map((t) =>
          t.tool === "ship" ? (
            <ToolWithMenu
              key={t.tool}
              label="Ship size"
              button={toolButton(t, true)}
              menu={(close) =>
                SHIP_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    className={pen.ship === size ? "active" : ""}
                    aria-pressed={pen.ship === size}
                    onClick={() => {
                      patchPen({ ship: size, tool: "ship" });
                      setSelected(null);
                      close();
                    }}
                  >
                    <ShipIcon size={size} color={pen.color === "rainbow" ? "#4f8edb" : pen.color} real />
                    <span>
                      <b>{SHIPS[size].name}</b>
                      <small>{SHIPS[size].rates}</small>
                    </span>
                  </button>
                ))
              }
            />
          ) : t.tool === "line" ? (
            <ToolWithMenu
              key={t.tool}
              label="Line type"
              button={toolButton(t, true)}
              menu={(close) =>
                (
                  [
                    ["free", "Free form", "Follows your hand", t.icon],
                    ["straight", "Straight", "From point A to point B", "M4 19L20 5"],
                  ] as [LineMode, string, string, string][]
                ).map(([mode, name, text, icon]) => (
                  <button
                    key={mode}
                    type="button"
                    className={pen.line === mode ? "active" : ""}
                    aria-pressed={pen.line === mode}
                    onClick={() => {
                      patchPen({ line: mode, tool: "line" });
                      setSelected(null);
                      close();
                    }}
                  >
                    <Icon d={icon} />
                    <span>
                      <b>{name}</b>
                      <small>{text}</small>
                    </span>
                  </button>
                ))
              }
            />
          ) : (
            toolButton(t)
          ),
        )}
      </div>

      <div className={`psStage ${video ? `two ${view}` : ""}`}>
        {video && (
          <div className="psVideo">
            <VideoSurface url={video.url} {...layer("drawing")} />
            {video.below}
          </div>
        )}
        <MapSurface mapUrl={mapUrl} port={port} wind={board.wind} onWind={(wind) => undo.change({ wind }, { tag: "wind" })} {...layer(mapLayer)} />
      </div>

      {panel && (
        <aside className="psPanel" aria-label="Drawing settings">
          <section>
            <h4>Label</h4>
            <div className="psGroups">
              {GROUPS.map((g, i) => {
                const off = hidden.has(g.name);
                return (
                  <div key={g.name}>
                    <button type="button" className={penNow.group === g.name ? "active" : ""} style={{ ["--ink" as string]: colors[g.name] === "rainbow" ? "#9a68d8" : (colors[g.name] ?? g.color) }} aria-pressed={penNow.group === g.name} aria-label={g.name} title={`${g.name} (${i + 1})`} onClick={() => pickGroup(g.name)}>
                      {g.letter}
                    </button>
                    <button
                      type="button"
                      className="psEye"
                      aria-pressed={!off}
                      aria-label={`${off ? "Show" : "Hide"} ${g.name}`}
                      title={`${off ? "Show" : "Hide"} ${g.name}`}
                      onClick={() =>
                        setHidden((h) => {
                          const n = new Set(h);
                          if (off) n.delete(g.name);
                          else n.add(g.name);
                          return n;
                        })
                      }
                    >
                      <Icon d={off ? "M4 4l16 16M9.500 6.300A9 9 0 0 1 12 6c5 0 8 4 9 6a15 15 0 0 1-2.700 3.500M6 8.200A15 15 0 0 0 3 12c1 2 4 6 9 6a9 9 0 0 0 3-.500" : "M3 12c1-2 4-6 9-6s8 4 9 6c-1 2-4 6-9 6s-8-4-9-6zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z"} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
          <section>
            <h4>Color</h4>
            <div className="psColors">
              {COLORS.map(([c, name]) => (
                <button key={c} type="button" className={`${penNow.color === c ? "active" : ""} ${c === "rainbow" ? "rainbow" : ""}`} aria-pressed={penNow.color === c} aria-label={name} title={name} style={c === "rainbow" ? undefined : { background: c }} onClick={() => pickColor(c)} />
              ))}
            </div>
          </section>
          <section>
            <h4>Width</h4>
            <div className="psWidths">
              {WIDTHS.map((w, i) => (
                <button key={w} type="button" className={penNow.width === w ? "active" : ""} aria-pressed={penNow.width === w} aria-label={`Width ${i + 1} of ${WIDTHS.length}`} onClick={() => pickWidth(w)}>
                  <i style={{ height: Math.max(2, w) }} />
                </button>
              ))}
            </div>
          </section>
          {chosen && <Chosen s={chosen} wind={board.wind} edit={edit} onRemove={removeChosen} />}
          <section>
            <h4>Wind</h4>
            <Slider label={`From ${compassName(board.wind + 180)}`} value={norm360(board.wind + 180)} min={0} max={355} step={5} suffix="°" onChange={(v) => undo.change({ wind: norm360(v + 180) }, { tag: "wind" })} />
            {ships > 0 && (() => {
              const g = weatherGauge(board[mapLayer], board.wind);
              return <p className={`psGauge ${g.holder ?? ""}`}>{g.text}</p>;
            })()}
            <details>
              <summary>Points of sail</summary>
              <ul className="psTiers">
                {TIERS.map((t) => (
                  <li key={t.key}>
                    <i style={{ background: t.color }} />
                    {t.label}
                    <small>{Math.round(t.speed * 100)}%</small>
                  </li>
                ))}
              </ul>
            </details>
          </section>
          <button
            type="button"
            className="psClear"
            disabled={!total}
            onClick={() => {
              // Undo brings it back, so there is no need to ask first.
              undo.change({ drawing: [], map: [] });
              setSelected(null);
            }}
          >
            Clear everything
          </button>
        </aside>
      )}
    </div>
  );
}

/** A ship on a button. "real" keeps the sizes in proportion to each other. */
function ShipIcon({ size, color, real = false }: { size: ShipSize; color: string; real?: boolean }) {
  const l = real ? SHIPS.first.length * 0.9 : SHIPS[size].length;
  return (
    <svg viewBox={`${-l * 0.62} ${-l * 0.66} ${l * 1.24} ${l * 1.24}`} width={real ? 46 : 26} height={real ? 46 : 26} aria-hidden="true">
      <g transform="rotate(38)">
        <ShipGlyph size={size} color={color} />
      </g>
    </svg>
  );
}

/** Settings of the selected shape. */
function Chosen({ s, wind, edit, onRemove }: { s: Shape; wind: number; edit: (p: Partial<Shape> | ((s: Shape) => Shape), tag: string) => void; onRemove: () => void }) {
  const a = s.tool === "cone" ? arc(s) : null,
    sail = s.tool === "ship" ? pointOfSail(s.heading ?? 0, wind) : null;
  return (
    <section className="psChosen">
      <h4>Selected {TOOLS.find((t) => t.tool === s.tool)?.name.toLowerCase()}</h4>
      <label className="psField">
        Text on the map
        <input value={s.label} maxLength={40} placeholder="None" onChange={(e) => edit({ label: e.target.value }, "text")} />
      </label>
      {s.tool === "ship" && (
        <>
          <div className="psSizes" role="group" aria-label="Ship size">
            {SHIP_SIZES.map((z) => (
              <button key={z} type="button" className={(s.size ?? "frigate") === z ? "active" : ""} aria-pressed={(s.size ?? "frigate") === z} title={`${SHIPS[z].name} · ${SHIPS[z].rates}`} aria-label={SHIPS[z].name} onClick={() => edit({ size: z }, "size")}>
                <ShipIcon size={z} color="currentColor" real />
              </button>
            ))}
          </div>
          <Slider label={`Heading ${compassName(s.heading ?? 0)}`} value={s.heading ?? 0} min={0} max={359} suffix="°" onChange={(heading) => edit({ heading }, "heading")} />
          <p className="psSail">
            <i style={{ background: sail!.color }} />
            {sail!.label}, about {Math.round(sail!.speed * 100)}% speed
          </p>
        </>
      )}
      {a && (
        <>
          <Slider label="Range" value={a.range} min={40} max={600} step={10} onChange={(r) => edit((x) => reshape(x, "aim", along(a.center, a.heading, r)), "range")} />
          <Slider label="Spread" value={a.spread} min={10} max={180} step={5} suffix="°" onChange={(spread) => edit({ spread }, "spread")} />
        </>
      )}
      {s.tool === "tower" && (
        <label className="psField">
          Number
          <input type="number" min={1} max={99} value={s.number ?? 1} onChange={(e) => edit({ number: Math.max(1, Math.min(99, Number(e.target.value) || 1)) }, "number")} />
        </label>
      )}
      <button type="button" className="psClear" onClick={onRemove}>
        Remove
      </button>
    </section>
  );
}
