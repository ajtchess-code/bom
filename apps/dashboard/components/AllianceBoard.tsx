"use client";
// The chart: alliances are circles, and guilds that belong to several alliances stand where the circles overlap.
import { useId, useMemo, useRef, useState } from "react";
import { DIPLOMACY_STYLES, allianceLabel, alliancesAt, diplomacyLine, diplomacyMemberships, guildTagSize, layoutDiplomacy, type Diplomacy, type DiplomacyGuild, type DiplomacyNode } from "@bom/shared";
import s from "./AllianceBoard.module.css";

type Props = {
  data: Diplomacy;
  guilds: DiplomacyGuild[];
  selected: string;
  onSelect: (id: string) => void;
  /** With this, guilds can be dragged. It gets the alliances of the place where the guild was dropped. */
  onMove?: (ref: string, allianceIds: string[]) => void;
};

export default function AllianceBoard({ data, guilds, selected, onSelect, onMove }: Props) {
  const chart = useMemo(() => layoutDiplomacy(data, guilds, onMove ? 860 : 1120), [data, guilds, Boolean(onMove)]), marker = useId(), svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const focus = chart.nodes.get(selected);
  const near = useMemo(() => {
    if (!focus) return null;
    const ids = new Set([focus.id]), ref = focus.id.slice(focus.id.indexOf(":") + 1);
    if (focus.guild) diplomacyMemberships(data, ref).forEach((a) => ids.add("alliance:" + a.id));
    else data.memberships.filter((m) => m.allianceId === ref).forEach((m) => ids.add("guild:" + m.guildTag));
    data.relations.filter((r) => r.from === focus.id || r.to === focus.id).forEach((r) => ids.add(r.from).add(r.to));
    return ids;
  }, [data, focus]);
  const point = (e: React.PointerEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse(), p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const target = drag?.moved ? new Set(alliancesAt(chart, drag.x, drag.y).map((id) => "alliance:" + id)) : null;
  const moving = drag?.moved ? chart.nodes.get(drag.id) : null;
  const pick = (n: DiplomacyNode) => onSelect(selected === n.id ? "" : n.id);
  const button = (n: DiplomacyNode) => ({
    role: "button", tabIndex: 0, "aria-pressed": selected === n.id, "aria-label": [n.label, n.guild?.name, n.detail].filter(Boolean).join(", "),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(n); } },
  });
  const statuses = Object.entries(DIPLOMACY_STYLES).filter(([key]) => data.relations.some((r) => r.status === key));

  return (
    <section aria-label="Alliance chart" className={s.board}>
      {!chart.nodes.size && <p className={s.none}>No guilds or alliances are on the chart yet.</p>}
      {chart.nodes.size > 0 && (
        <div className={s.viewport}>
          <svg ref={svg} viewBox={`0 0 ${chart.width} ${chart.height}`} className={s.chart} data-drag={drag?.moved || undefined}>
            <defs>
              {statuses.map(([key, style]) => <marker key={key} id={marker + key} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><polygon points="0,0 8,4 0,8" fill={style.color} /></marker>)}
            </defs>
            <rect width={chart.width} height={chart.height} fill="transparent" onClick={() => onSelect("")} />
            {chart.alliances.map((a) => (
              <circle key={a.id} cx={a.x} cy={a.y} r={a.r} className={s.alliance} data-on={selected === a.id || target?.has(a.id) || undefined} data-off={(target ? !target.has(a.id) : near && !near.has(a.id)) || undefined} style={{ fill: a.color, stroke: a.color }} onClick={() => pick(a)} />
            ))}
            <g className={s.lines}>
              {data.relations.map((r) => {
                const from = chart.nodes.get(r.from), to = chart.nodes.get(r.to), style = DIPLOMACY_STYLES[r.status];
                if (!from || !to || !style) return null;
                const mine = !focus || r.from === focus.id || r.to === focus.id;
                return <line key={r.from + r.to} {...diplomacyLine(from, to, data.relations.some((o) => o.from === r.to && o.to === r.from))} stroke={style.color} strokeDasharray={style.dash} data-off={!mine || undefined} markerEnd={r.directed ? `url(#${marker + r.status})` : undefined}><title>{`${from.label} ${r.directed ? "→" : "↔"} ${to.label}: ${style.label}`}</title></line>;
              })}
            </g>
            {chart.guilds.map((g) => {
              return (
                <g key={g.id} {...button(g)} className={s.guild} data-on={selected === g.id || undefined} data-off={(near && !near.has(g.id)) || (drag?.moved && drag.id === g.id) || undefined} data-move={onMove ? true : undefined} transform={`translate(${g.x} ${g.y})`}
                  onPointerDown={(e) => { if (!onMove || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ id: g.id, x: g.x, y: g.y, moved: false }); }}
                  onPointerMove={(e) => { if (drag?.id !== g.id) return; const p = point(e); if (drag.moved || Math.hypot(p.x - g.x, p.y - g.y) > 34) setDrag({ id: g.id, ...p, moved: true }); }}
                  onPointerUp={() => { if (drag?.id !== g.id) return; if (drag.moved) onMove!(g.id.slice(6), alliancesAt(chart, drag.x, drag.y)); else pick(g); setDrag(null); }}
                  onPointerCancel={() => setDrag(null)}
                  onClick={onMove ? undefined : () => pick(g)}>
                  <title>{[g.label, g.guild?.name, g.faction, g.detail].filter(Boolean).join(" · ")}</title>
                  <circle r={g.r} style={{ stroke: g.color }} />
                  <text y="5" fontSize={guildTagSize(g.label)}>{g.label}</text>
                </g>
              );
            })}
            {chart.alliances.map((a) => {
              const l = allianceLabel(a, chart.width);
              return (
                <g key={a.id} {...button(a)} className={s.name} data-on={selected === a.id || undefined} data-off={(near && !near.has(a.id)) || undefined} onClick={() => pick(a)}>
                  <title>{`${a.label} · ${a.detail}`}</title>
                  <rect x={l.x - l.w / 2} y={l.y - 13} width={l.w} height={26} rx={13} style={{ stroke: a.color }} />
                  <text x={l.x} y={l.y + 5} fontSize="13.5">{l.text}</text>
                </g>
              );
            })}
            {moving && drag && <g className={s.guild} transform={`translate(${drag.x} ${drag.y})`} pointerEvents="none"><circle r={moving.r} style={{ stroke: moving.color }} /><text y="5" fontSize={guildTagSize(moving.label)}>{moving.label}</text></g>}
            {chart.independentTop !== null && <text x="26" y={chart.independentTop + 22} className={s.free}>Independent</text>}
          </svg>
        </div>
      )}
      {statuses.length > 0 && (
        <ul className={s.legend} aria-label="Lines">
          {statuses.map(([key, style]) => <li key={key}><svg width="32" height="10" aria-hidden="true"><line x1="1" y1="5" x2="31" y2="5" stroke={style.color} strokeWidth="3" strokeDasharray={style.dash} /></svg>{style.label}</li>)}
        </ul>
      )}
    </section>
  );
}
