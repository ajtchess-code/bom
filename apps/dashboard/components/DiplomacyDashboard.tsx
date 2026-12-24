"use client";
// Guilds & Alliances: the chart for everyone. In Admin, guilds are dragged into circles and edited beside the chart.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { DIPLOMACY_FACTIONS, DIPLOMACY_STYLES, diplomacyFaction, diplomacyMemberships, diplomacyOverlaps, emptyDiplomacy, guildReference, normalizeDiplomacy, validateDiplomacy, type Diplomacy, type DiplomacyFaction, type DiplomacyGuild, type DiplomacyRelation, type DiplomacyStatus } from "@bom/shared";
import AllianceBoard from "./AllianceBoard";
import { operationsApi } from "./operationsApi";
import s from "./Diplomacy.module.css";

type Snapshot = { revision: number; data: Diplomacy; guilds: DiplomacyGuild[]; canManage: boolean };
const COLORS = ["#60bda0", "#aa82e5", "#d8ad44", "#e16c65", "#6e9de0", "#e08fc0", "#8fbf5a", "#e0924f"];
const STATUSES = ["ALLIED", "UNOFFICIALLY_ALLIED", "NEUTRAL", "HOSTILE"] as const;
const pairOf = (r: DiplomacyRelation, a: string, b: string) => (r.from === a && r.to === b) || (r.from === b && r.to === a);

export default function DiplomacyDashboard({ admin = false }: { admin?: boolean }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [data, setData] = useState<Diplomacy>(emptyDiplomacy), [past, setPast] = useState<Diplomacy[]>([]);
  const [selected, setSelected] = useState(""), [query, setQuery] = useState(""), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = Boolean(snapshot) && JSON.stringify(data) !== JSON.stringify(snapshot!.data);

  async function load() {
    const got: Snapshot = await operationsApi("community/diplomacy"), next = normalizeDiplomacy(got.data);
    setSnapshot({ ...got, data: next });
    setData(next);
    setPast([]);
  }
  useEffect(() => void load().catch((e) => setNote({ ok: false, text: e.message })), []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    window.dispatchEvent(new CustomEvent("bom:dirty", { detail: { dirty } }));
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.dispatchEvent(new CustomEvent("bom:dirty", { detail: { dirty: false } }));
    };
  }, [dirty]);

  const catalogue = snapshot?.guilds ?? [], guilds = useMemo(() => new Map(catalogue.map((g) => [guildReference(g), g])), [catalogue]);
  const refOf = (id: string) => id.slice(id.indexOf(":") + 1);
  const label = (id: string) => (id.startsWith("guild:") ? guilds.get(refOf(id))?.tag ?? refOf(id) : data.alliances.find((a) => a.id === refOf(id))?.name ?? "");
  const guildLabel = (ref: string) => { const g = guilds.get(ref); return g ? [g.tag, g.name].filter(Boolean).join(" · ") : ref; };
  const editable = admin && Boolean(snapshot?.canManage);
  const change = (next: Partial<Diplomacy>) => { setPast((p) => [...p.slice(-49), data]); setData((d) => ({ ...d, ...next })); setNote(null); };
  const join = (ref: string, ids: string[]) => {
    const now = diplomacyMemberships(data, ref).map((a) => a.id);
    if (now.length === ids.length && now.every((id) => ids.includes(id))) return;
    change({ memberships: [...data.memberships.filter((m) => m.guildTag !== ref), ...ids.map((allianceId) => ({ guildTag: ref, allianceId }))] });
  };
  function remove(id: string) {
    const ref = refOf(id), relations = data.relations.filter((r) => r.from !== id && r.to !== id);
    if (id.startsWith("guild:")) {
      const { [ref]: _gone, ...guildFactions } = data.guildFactions ?? {};
      change({ relations, guildFactions, trackedGuilds: data.trackedGuilds.filter((g) => g !== ref), memberships: data.memberships.filter((m) => m.guildTag !== ref) });
    } else change({ relations, alliances: data.alliances.filter((a) => a.id !== ref), memberships: data.memberships.filter((m) => m.allianceId !== ref) });
    setSelected("");
  }
  function addAlliance() {
    const id = crypto.randomUUID(), names = new Set(data.alliances.map((a) => a.name));
    let name = "New Alliance";
    for (let i = 2; names.has(name); i++) name = `New Alliance ${i}`;
    change({ alliances: [...data.alliances, { id, name, color: COLORS.find((c) => !data.alliances.some((a) => a.color.toLowerCase() === c)) ?? COLORS[0]! }] });
    setSelected("alliance:" + id);
  }
  async function save() {
    if (!snapshot) return;
    setBusy(true);
    setNote(null);
    try {
      const valid = validateDiplomacy(data, catalogue.map(guildReference));
      const saved = await operationsApi("community/diplomacy", { method: "PUT", body: JSON.stringify({ revision: snapshot.revision, data: valid }) });
      setSnapshot({ ...snapshot, revision: saved.revision, data: valid });
      setData(valid);
      setPast([]);
      setNote({ ok: true, text: "Saved. The picture in Discord changes shortly." });
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const q = query.trim().toLowerCase();
  const ids = [...data.alliances.map((a) => "alliance:" + a.id), ...data.trackedGuilds.map((ref) => "guild:" + ref)];
  const found = q ? ids.filter((id) => [label(id), ...(id.startsWith("guild:") ? [guilds.get(refOf(id))?.name, ...(guilds.get(refOf(id))?.aliases ?? [])] : [])].some((t) => t?.toLowerCase().includes(q))).slice(0, 12) : [];
  const current = ids.includes(selected) ? selected : "", ref = refOf(current);
  const isGuild = current.startsWith("guild:"), alliance = data.alliances.find((a) => a.id === ref);
  const links = data.relations.filter((r) => r.from === current || r.to === current);
  const free = [...guilds.keys()].filter((g) => !data.trackedGuilds.includes(g)).sort((a, b) => guildLabel(a).localeCompare(guildLabel(b)));
  const byLabel = (a: string, b: string) => label(a).localeCompare(label(b));

  if (admin && snapshot && !snapshot.canManage) return <p role="alert">Only port battle officers can edit this chart.</p>;
  return (
    <div className={s.page}>
      {!admin && <h1>Guilds &amp; Alliances</h1>}
      <div className={s.bar}>
        <div className={s.find}>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a guild or alliance" aria-label="Find a guild or alliance" onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { setSelected(found[0]); setQuery(""); } }} />
          {q && <div>{found.map((id) => <button key={id} type="button" className={s.hit} onClick={() => { setSelected(id); setQuery(""); }}>{id.startsWith("guild:") ? guildLabel(refOf(id)) : label(id)}</button>)}{!found.length && <p>Nothing found.</p>}</div>}
        </div>
        <div className={s.actions}>
          {editable && (
            <>
              <button className="outlineButton" disabled={busy || !past.length} onClick={() => { setData(past.at(-1)!); setPast(past.slice(0, -1)); }}>Undo</button>
              {dirty && <button className="outlineButton" disabled={busy} onClick={() => { if (confirm("Discard your changes?")) { setBusy(true); void load().catch((e) => setNote({ ok: false, text: e.message })).finally(() => setBusy(false)); } }}>Discard</button>}
              <button className="primaryButton" disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
            </>
          )}
          {!admin && snapshot?.canManage && <Link className="outlineButton" href="/dashboard/admin/diplomacy">Edit</Link>}
          {!admin && <a className="outlineButton" href="/api/internal/community/diplomacy/chart" target="_blank" rel="noreferrer">Open as Picture</a>}
        </div>
      </div>
      {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}
      {!snapshot ? !note && <p>Loading…</p> : (
        <div className={s.columns}>
          <AllianceBoard data={data} guilds={catalogue} selected={current} onSelect={setSelected} onMove={editable && !busy ? join : undefined} />
          <aside className={s.side} aria-label="Details">
            {!current && (editable ? (
              <>
                <h2>Edit the Chart</h2>
                <p>Drag a guild into a circle to add it to that alliance. Drop it where two circles overlap to add it to both, or outside to make it independent. Click a guild or an alliance to change it.</p>
                <label>Add a guild
                  <select value="" onChange={(e) => { const add = e.target.value; if (!add) return; change({ trackedGuilds: [...data.trackedGuilds, add] }); setSelected("guild:" + add); }}>
                    <option value="">Choose a guild</option>
                    {free.map((g) => <option key={g} value={g}>{guildLabel(g)}</option>)}
                  </select>
                </label>
                <button className="outlineButton" onClick={addAlliance}>New Alliance</button>
              </>
            ) : <><h2>How to Read This</h2><p>Each large circle is an alliance. A guild where circles overlap belongs to all of them. Click a guild or an alliance to see its links.</p></>)}

            {current && (
              <>
                <div className={s.title}>
                  <h2>{label(current)}</h2>
                  <button type="button" className={s.close} aria-label="Close" onClick={() => setSelected("")}>×</button>
                </div>
                {isGuild && guilds.get(ref)?.name && <p>{guilds.get(ref)!.name}</p>}
                {isGuild && !editable && <p>{diplomacyFaction(ref, guilds.get(ref), data)}</p>}
              </>
            )}
            {current && isGuild && (editable ? (
              <>
                <fieldset>
                  <legend>Alliances</legend>
                  <div className={s.chips}>
                    {data.alliances.map((a) => {
                      const on = data.memberships.some((m) => m.guildTag === ref && m.allianceId === a.id), mine = diplomacyMemberships(data, ref).map((x) => x.id);
                      return <button key={a.id} type="button" className={s.chip} aria-pressed={on} style={{ "--c": a.color } as React.CSSProperties} onClick={() => join(ref, on ? mine.filter((x) => x !== a.id) : [...mine, a.id])}>{a.name}</button>;
                    })}
                    {!data.alliances.length && <p>There are no alliances yet.</p>}
                  </div>
                </fieldset>
                <label>Faction
                  <select value={data.guildFactions?.[ref] ?? ""} onChange={(e) => { const { [ref]: _old, ...rest } = data.guildFactions ?? {}; change({ guildFactions: e.target.value ? { ...rest, [ref]: e.target.value as DiplomacyFaction } : rest }); }}>
                    <option value="">From the guild list ({diplomacyFaction(ref, guilds.get(ref), { ...data, guildFactions: {} })})</option>
                    {DIPLOMACY_FACTIONS.map((f) => <option key={f}>{f}</option>)}
                  </select>
                </label>
              </>
            ) : <p>{diplomacyMemberships(data, ref).map((a) => a.name).join(", ") || "Independent"}</p>)}

            {alliance && (
              <>
                {editable && (
                  <>
                    <label>Name<input key={alliance.id} defaultValue={alliance.name} maxLength={80} onBlur={(e) => { const name = e.target.value.trim(); if (!name) e.target.value = alliance.name; else if (name !== alliance.name) change({ alliances: data.alliances.map((a) => (a.id === ref ? { ...a, name } : a)) }); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
                    <fieldset>
                      <legend>Color</legend>
                      <div className={s.colors}>
                        {[...new Set([...COLORS, alliance.color.toLowerCase()])].map((c) => <button key={c} type="button" className={s.color} aria-label={c} aria-pressed={alliance.color.toLowerCase() === c} style={{ background: c }} onClick={() => change({ alliances: data.alliances.map((a) => (a.id === ref ? { ...a, color: c } : a)) })} />)}
                      </div>
                    </fieldset>
                  </>
                )}
                <fieldset>
                  <legend>Guilds</legend>
                  <div className={s.chips}>
                    {data.memberships.filter((m) => m.allianceId === ref).map((m) => "guild:" + m.guildTag).sort(byLabel).map((id) => <button key={id} type="button" className={s.chip} onClick={() => setSelected(id)}>{label(id)}</button>)}
                    {!data.memberships.some((m) => m.allianceId === ref) && <p>No guilds yet.</p>}
                  </div>
                </fieldset>
                {editable && (
                  <label>Add a guild
                    <select value="" onChange={(e) => { const g = e.target.value; if (g) change({ trackedGuilds: data.trackedGuilds.includes(g) ? data.trackedGuilds : [...data.trackedGuilds, g], memberships: [...data.memberships, { guildTag: g, allianceId: ref }] }); }}>
                      <option value="">Choose a guild</option>
                      {[...new Set([...data.trackedGuilds, ...guilds.keys()])].filter((g) => !data.memberships.some((m) => m.allianceId === ref && m.guildTag === g)).sort((a, b) => guildLabel(a).localeCompare(guildLabel(b))).map((g) => <option key={g} value={g}>{guildLabel(g)}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}

            {current && (editable || links.length > 0) && (
              <fieldset>
                <legend>Links</legend>
                <ul className={s.links}>
                  {links.map((r) => {
                    const other = r.from === current ? r.to : r.from, clash = data.relations.find((x) => x !== r && diplomacyOverlaps(data, r, x));
                    return (
                      <li key={r.from + r.to}>
                        <button type="button" className={s.other} onClick={() => setSelected(other)}>{r.directed ? (r.from === current ? "→ " : "← ") : ""}{label(other)}</button>
                        {editable ? (
                          <>
                            <select aria-label={`Link with ${label(other)}`} value={r.status} onChange={(e) => change({ relations: data.relations.map((x) => (x === r ? { ...r, status: e.target.value as DiplomacyStatus } : x)) })}>
                              {[...STATUSES, ...(r.status === "NAP" ? (["NAP"] as const) : [])].map((k) => <option key={k} value={k}>{DIPLOMACY_STYLES[k].label}</option>)}
                            </select>
                            <button type="button" className={s.close} aria-label={`Remove the link with ${label(other)}`} onClick={() => change({ relations: data.relations.filter((x) => x !== r) })}>×</button>
                          </>
                        ) : <span><i style={{ background: DIPLOMACY_STYLES[r.status].color }} />{DIPLOMACY_STYLES[r.status].label}</span>}
                        {editable && clash && <small>{label(clash.from)} and {label(clash.to)} are {DIPLOMACY_STYLES[clash.status].label.toLowerCase()}.</small>}
                      </li>
                    );
                  })}
                </ul>
                {editable && (
                  <select aria-label="Add a link" value="" onChange={(e) => { if (e.target.value) change({ relations: [...data.relations, { from: current, to: e.target.value, status: "ALLIED", directed: false }] }); }}>
                    <option value="">Add a link with…</option>
                    {ids.filter((id) => id !== current && !data.relations.some((r) => pairOf(r, current, id))).sort((a, b) => a[0]!.localeCompare(b[0]!) || byLabel(a, b)).map((id) => <option key={id} value={id}>{id.startsWith("guild:") ? guildLabel(refOf(id)) : label(id)}</option>)}
                  </select>
                )}
              </fieldset>
            )}
            {current && editable && <button className="outlineButton" onClick={() => remove(current)}>{isGuild ? "Remove From Chart" : "Remove Alliance"}</button>}
          </aside>
        </div>
      )}
    </div>
  );
}
