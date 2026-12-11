"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  DIPLOMACY_STYLES, diplomacyLine, diplomacyMemberships, diplomacyScope, layoutDiplomacy,
  type Diplomacy, type DiplomacyGuild, type DiplomacyRelation,
} from "@bom/shared";
import styles from "./AllianceBoard.module.css";

type Props = {
  data: Diplomacy;
  guilds: DiplomacyGuild[];
  revealGuildLinks?: boolean;
  onPick?: (id: string) => void;
  onEditLink?: (relation: DiplomacyRelation) => void;
};

export default function AllianceBoard({data, guilds, onPick, onEditLink, revealGuildLinks = false}: Props) {
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [guildLinks, setGuildLinks] = useState(revealGuildLinks);
  const marker = useId();
  const buttons = useRef(new Map<string,HTMLButtonElement>());
  const {width,height,groups,nodes} = useMemo(() => layoutDiplomacy(data,guilds), [data,guilds]);
  const focus = nodes.get(selected);
  const memberships = focus?.guild ? diplomacyMemberships(data,focus.id.slice(6)) : [];
  const selectedEndpoints = new Set(focus ? [focus.id,...memberships.map(a => "alliance:"+a.id)] : []);
  const relevant = data.relations.filter(r => selectedEndpoints.has(r.from) || selectedEndpoints.has(r.to));
  const links = focus ? relevant : data.relations.filter(r => guildLinks || diplomacyScope(r) !== "Guild agreement");
  const highlighted = new Set([...selectedEndpoints,...links.flatMap(r => [r.from,r.to])]);
  if (focus && !focus.guild) {
    data.memberships.filter(m => "alliance:"+m.allianceId === focus.id).forEach(m => highlighted.add("guild:"+m.guildTag));
  }
  const label = (id: string) => nodes.get(id)?.label ?? id;
  const q = query.trim().toLowerCase();
  const results = q ? [...nodes.values()].filter(n => [n.label,n.guild?.name,...(n.guild?.aliases??[])].some(s => s?.toLowerCase().includes(q))) : [];
  const statuses = Object.entries(DIPLOMACY_STYLES).filter(([key]) => key !== "NAP" || data.relations.some(r => r.status === key));

  return <section aria-label="Diplomacy chart" className={styles.board}>
    <div className={styles.controls}>
      <label>Find a guild or alliance <input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label><input type="checkbox" checked={guildLinks} onChange={e => setGuildLinks(e.target.checked)} /> Show guild links</label>
      {focus && <button type="button" onClick={() => setSelected("")}>Clear selection</button>}
    </div>
    {q && <div className={styles.results} aria-label="Search results">
      {results.length ? results.map(n => <button key={n.id} type="button" onClick={() => { setSelected(n.id); setQuery(""); buttons.current.get(n.id)?.focus(); }}>{n.label}{n.guild?.name ? " · "+n.guild.name : ""}</button>) : <span>No matching guilds or alliances.</span>}
    </div>}
    <ul className={styles.legend} aria-label="Relationship line styles">
      {statuses.map(([status,style]) => <li key={status}>
        <svg width="32" height="12" aria-hidden="true"><line x1="1" y1="6" x2="31" y2="6" stroke={style.color} strokeWidth="3" strokeDasharray={style.dash} /></svg>
        {style.label}
      </li>)}
    </ul>
    {nodes.size === 0 && <p>No guilds or alliances have been added to the chart.</p>}
    <div className={styles.viewport} tabIndex={0} aria-label="Scrollable faction chart">
      <div className={styles.canvas} style={{width,height}}>
        {groups.map(g => <div className={styles.faction} key={g.label} style={{left:g.x,top:g.y,width:g.width,height:g.height}}>{g.label}</div>)}
        <svg className={styles.lines} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          <defs>{statuses.map(([status,style]) => <marker key={status} id={marker+status} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><polygon points="0,0 8,4 0,8" fill={style.color} /></marker>)}</defs>
          {links.map(r => {
            const from = nodes.get(r.from), to = nodes.get(r.to), style = DIPLOMACY_STYLES[r.status];
            if (!from || !to || !style) return null;
            return <line key={JSON.stringify([r.from,r.to])} {...diplomacyLine(from,to,links.some(other => other.from === r.to && other.to === r.from))} stroke={style.color} strokeWidth={3} strokeDasharray={style.dash} className={onEditLink ? styles.editableLine : undefined} onClick={onEditLink ? () => onEditLink(r) : undefined} markerEnd={r.directed ? `url(#${marker+r.status})` : undefined} />;
          })}
        </svg>
        {[...nodes.values()].map(n => <button type="button" key={n.id} ref={element => {if(element) buttons.current.set(n.id,element); else buttons.current.delete(n.id);}} className={styles.node} aria-pressed={selected === n.id} data-muted={!!focus&&!highlighted.has(n.id)} title={[n.label,n.guild?.name,n.detail].filter(Boolean).join(" · ")} style={{left:n.x,top:n.y,width:n.width,height:n.height,borderColor:n.color}} onClick={() => {setSelected(selected === n.id ? "" : n.id);onPick?.(n.id);}}>
          <strong>{n.label}</strong>
          {n.guild?.name && <span>{n.guild.name}</span>}
          <small>{n.detail}</small>
        </button>)}
      </div>
    </div>
    {focus && <section className={styles.details} aria-label="Selected relationships">
      <h2>{focus.label}{focus.guild?.name ? " · "+focus.guild.name : ""}</h2>
      {focus.guild ? <p>{memberships.map(a=>a.name).join(" · ") || "Independent"}</p> :
        <p>{data.memberships.filter(m => "alliance:"+m.allianceId === focus.id).map(m => label("guild:"+m.guildTag)).join(" · ") || "No member guilds"}</p>}
      {relevant.length ? <ul>{relevant.map(r => <li key={JSON.stringify([r.from,r.to])}>
        <strong>{label(r.from)} {r.directed ? "→" : "↔"} {label(r.to)}</strong>
        <span style={{color:DIPLOMACY_STYLES[r.status]?.color}}>{DIPLOMACY_STYLES[r.status]?.label} · {diplomacyScope(r)}</span>
        {onEditLink && <button type="button" onClick={() => onEditLink(r)}>Edit link</button>}
      </li>)}</ul> : <p>No relationships recorded.</p>}
    </section>}
  </section>;
}
