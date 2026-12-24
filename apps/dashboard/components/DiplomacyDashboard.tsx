"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  DIPLOMACY_FACTIONS, DIPLOMACY_STYLES, diplomacyFaction, diplomacyOverlaps, diplomacyScope,
  emptyDiplomacy, guildReference, normalizeDiplomacy, validateDiplomacy,
  type Diplomacy, type DiplomacyFaction, type DiplomacyGuild, type DiplomacyRelation, type DiplomacyStatus,
} from "@bom/shared";
import AllianceBoard from "./AllianceBoard";
import { operationsApi } from "./operationsApi";
import "./CommunityOperations.css";

type Snapshot = {revision: number; data: Diplomacy; guilds: DiplomacyGuild[]; canManage: boolean};
const newStatuses = ["ALLIED", "UNOFFICIALLY_ALLIED", "HOSTILE", "NEUTRAL"] as const;
const blankLink: DiplomacyRelation = {from:"",to:"",status:"ALLIED",directed:false};

export default function DiplomacyDashboard({admin = false}: {admin?: boolean}) {
  const [snapshot,setSnapshot] = useState<Snapshot|null>(null);
  const [data,setData] = useState<Diplomacy>(emptyDiplomacy);
  const [notice,setNotice] = useState("");
  const [dirty,setDirty] = useState(false);
  const [busy,setBusy] = useState(false);
  const [guild,setGuild] = useState("");
  const [allianceId,setAllianceId] = useState("");
  const [name,setName] = useState("");
  const [color,setColor] = useState("#60dac2");
  const [link,setLink] = useState(blankLink);
  const [editing,setEditing] = useState<DiplomacyRelation|null>(null);
  const linkEditor = useRef<HTMLFormElement>(null);

  async function load() {
    const result: Snapshot = await operationsApi("community/diplomacy");
    setSnapshot(result);
    setData(normalizeDiplomacy(result.data));
    setDirty(false);
    setGuild("");
    setAllianceId("");
    setName("");
    setColor("#60dac2");
    setLink(blankLink);
    setEditing(null);
  }

  useEffect(() => { void load().catch(e => setNotice(e.message)); }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload",warn);
    window.dispatchEvent(new CustomEvent("bom:dirty",{detail:{dirty}}));
    return () => {
      window.removeEventListener("beforeunload",warn);
      window.dispatchEvent(new CustomEvent("bom:dirty",{detail:{dirty:false}}));
    };
  },[dirty]);

  const catalogue = snapshot?.guilds ?? [];
  const guildInfo = new Map(catalogue.map(g => [guildReference(g),g]));
  const guildLabel = (ref: string) => {
    const g = guildInfo.get(ref);
    return g ? [g.tag,g.name].filter(Boolean).join(" · ") : ref;
  };
  const endpoints = [
    ...data.trackedGuilds.map(ref => ({id:"guild:"+ref,label:guildLabel(ref)})),
    ...data.alliances.map(a => ({id:"alliance:"+a.id,label:a.name})),
  ];
  const label = (id: string) => endpoints.find(e => e.id === id)?.label ?? id;
  const update = (next: Diplomacy) => {setData(next);setDirty(true);};
  const samePair = (a: DiplomacyRelation,b: DiplomacyRelation) =>
    (a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from);
  const existing = editing ?? data.relations.find(r => !r.directed && samePair(r,link));
  const overlap = data.relations.filter(r => r !== existing && diplomacyOverlaps(data,link,r));

  async function save() {
    if (!snapshot || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const validated = validateDiplomacy(data,catalogue.map(guildReference));
      const result = await operationsApi("community/diplomacy",{method:"PUT",body:JSON.stringify({revision:snapshot.revision,data:validated})});
      setSnapshot({...snapshot,revision:result.revision,data:validated});
      setDirty(false);
      setNotice("Chart saved. The Discord embed will refresh automatically.");
    } catch(e) {
      setNotice(e instanceof Error ? e.message : "Could not save the chart.");
    } finally { setBusy(false); }
  }

  function editLink(relation: DiplomacyRelation) {
    setEditing(relation);
    setLink(relation);
    linkEditor.current?.scrollIntoView({block:"nearest"});
  }

  function pick(id: string) {
    if (editing || link.to || !link.from) {
      setEditing(null);
      setLink({...blankLink,from:id});
      return;
    }
    if (id === link.from) {
      setLink(blankLink);
      return;
    }
    if (id.split(":")[0] !== link.from.split(":")[0]) {
      setLink({...blankLink,from:id});
      return;
    }
    const prior = data.relations.find(r => !r.directed && samePair(r,{...link,to:id}));
    editLink(prior ?? {...link,to:id});
    setEditing(prior ?? null);
  }

  function removeEndpoint(id: string) {
    if (!window.confirm(`Remove ${label(id)} from the chart along with its memberships and links?`)) return;
    const ref = id.slice(id.indexOf(":")+1);
    const base = {...data,relations:data.relations.filter(r => r.from !== id && r.to !== id)};
    if (id.startsWith("guild:")) {
      const guildFactions = {...data.guildFactions};
      delete guildFactions[ref];
      update({...base,guildFactions,trackedGuilds:data.trackedGuilds.filter(g => g !== ref),memberships:data.memberships.filter(m => m.guildTag !== ref)});
      setGuild("");
    } else {
      update({...base,alliances:data.alliances.filter(a => a.id !== ref),memberships:data.memberships.filter(m => m.allianceId !== ref)});
      setAllianceId("");setName("");setColor("#60dac2");
    }
    setEditing(null);setLink(blankLink);
  }

  if (admin && snapshot && !snapshot.canManage) return <p role="alert">Port Battle officer access is required to edit the chart.</p>;
  const editable = admin && !!snapshot?.canManage;
  return <div className="opsPage">
    <header>
      {admin ? <p>Place guilds by faction, assign memberships, and connect chart nodes.</p> : <h1>Guilds &amp; Alliances</h1>}
      <div className="opsActions">
        <a className="outlineButton" href="/api/internal/community/diplomacy/chart" target="_blank" rel="noreferrer">Open chart image</a>
        {snapshot?.canManage && !admin && <Link className="outlineButton" href="/dashboard/admin/diplomacy">Edit chart in Admin</Link>}
        {editable && <><button type="button" className="goldButton" disabled={busy || !dirty} onClick={() => void save()}>Save chart</button>
          <button type="button" className="outlineButton" disabled={busy} onClick={() => {if (!dirty || window.confirm("Discard unsaved chart changes?")) {
            setBusy(true);
            void load().then(() => setNotice("Chart reloaded.")).catch(e => setNotice(e.message)).finally(() => setBusy(false));
          }}}>Reload chart</button></>}
      </div>
    </header>
    {notice && <p className="opsNotice" role="status">{notice}</p>}
    {snapshot ? <AllianceBoard data={data} guilds={catalogue} onPick={editable && !busy ? pick : undefined} onEditLink={editable && !busy ? editLink : undefined} revealGuildLinks={editable} /> : !notice && <p>Loading chart…</p>}
    {editable && <fieldset disabled={busy}>
      <div className="opsGrid">
        <section className="opsCard">
          <h2>Guild placement</h2>
          <label>Guild <select value={guild} onChange={e => setGuild(e.target.value)}>
            <option value="">Choose a guild</option>
            {[...new Set([...data.trackedGuilds,...guildInfo.keys()])].sort((a,b) => guildLabel(a).localeCompare(guildLabel(b))).map(ref => <option key={ref} value={ref}>{guildLabel(ref)}{data.trackedGuilds.includes(ref) ? " (on chart)" : ""}</option>)}
          </select></label>
          {guild && !data.trackedGuilds.includes(guild) && <button type="button" onClick={() => update({...data,trackedGuilds:[...data.trackedGuilds,guild]})}>Add guild to chart</button>}
          {guild && data.trackedGuilds.includes(guild) && <>
            <label>Faction <select value={data.guildFactions?.[guild] ?? ""} onChange={e => {
              const guildFactions = {...data.guildFactions};
              if(e.target.value) guildFactions[guild]=e.target.value as DiplomacyFaction;
              else delete guildFactions[guild];
              update({...data,guildFactions});
            }}><option value="">Catalogue · {diplomacyFaction(guild,guildInfo.get(guild),{...data,guildFactions:{}})}</option>
              {DIPLOMACY_FACTIONS.map(f => <option key={f}>{f}</option>)}
            </select></label>
            <fieldset><legend>Alliance memberships</legend>
              {!data.alliances.length && <p>No alliances created.</p>}
              {data.alliances.map(a => <label key={a.id}><input type="checkbox" checked={data.memberships.some(m => m.guildTag === guild && m.allianceId === a.id)} onChange={e => update({...data,memberships:e.target.checked ? [...data.memberships,{guildTag:guild,allianceId:a.id}] : data.memberships.filter(m => m.guildTag !== guild || m.allianceId !== a.id)})} /> {a.name}</label>)}
            </fieldset>
            <button type="button" onClick={() => removeEndpoint("guild:"+guild)}>Remove guild from chart</button>
          </>}
        </section>
        <form className="opsCard" onSubmit={e => {
          e.preventDefault();
          const clean = name.trim();if (!clean) return;
          const alliance = {id:allianceId || crypto.randomUUID(),name:clean,color};
          update({...data,alliances:allianceId ? data.alliances.map(a => a.id === allianceId ? alliance : a) : [...data.alliances,alliance]});
          setAllianceId(alliance.id);
        }}>
          <h2>Alliances</h2>
          <label>Alliance <select value={allianceId} onChange={e => {
            const a = data.alliances.find(a => a.id === e.target.value);
            setAllianceId(a?.id ?? "");setName(a?.name ?? "");setColor(a?.color ?? "#60dac2");
          }}><option value="">New alliance</option>{data.alliances.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label>Name <input value={name} onChange={e => setName(e.target.value)} required maxLength={80} /></label>
          <label>Color <input type="color" value={color} onChange={e => setColor(e.target.value)} /></label>
          <button>{allianceId ? "Apply alliance changes" : "Add alliance"}</button>
          {allianceId && <button type="button" onClick={() => removeEndpoint("alliance:"+allianceId)}>Remove alliance</button>}
        </form>
      </div>
      <form ref={linkEditor} className="opsCard" onSubmit={e => {
        e.preventDefault();
        if (!link.from || !link.to || link.from === link.to) return;
        const next = {...data,relations:[...data.relations.filter(r => r !== existing),link]};
        try {
          validateDiplomacy(next,catalogue.map(guildReference));
          update(next); setLink(blankLink);setEditing(null);setNotice("Link updated in the preview. Save chart to publish.");
        } catch(e) {setNotice(e instanceof Error ? e.message : "Invalid relationship.");}
      }}>
        <h2>{existing ? "Edit relationship" : "Connect two guilds or alliances"}</h2>
        <button type="button" onClick={() => {setEditing(null);setLink(blankLink);}}>New link</button>
        <label>From <select value={link.from} onChange={e => {setEditing(null);setLink({...blankLink,from:e.target.value});}} required>
          <option value="">Choose a node</option>{endpoints.map(ep => <option key={ep.id} value={ep.id}>{ep.label}</option>)}
        </select></label>
        <label>To <select value={link.to} onChange={e => {
          const to=e.target.value;
          const prior=data.relations.find(r => !r.directed && samePair(r,{...link,to}));
          setEditing(prior??null);setLink(prior??{...blankLink,from:link.from,to});
        }} required>
          <option value="">Choose a node</option>
          {endpoints.filter(ep => ep.id !== link.from && (ep.id === link.to || ep.id.split(":")[0] === link.from.split(":")[0])).map(ep => <option key={ep.id} value={ep.id}>{ep.label}</option>)}
        </select></label>
        <label>Status <select value={link.status} onChange={e => setLink({...link,status:e.target.value as DiplomacyStatus})}>
          {[...newStatuses,...(editing?.status==="NAP" ? ["NAP"] as const : [])].map(status => <option key={status} value={status}>{DIPLOMACY_STYLES[status].label}</option>)}
        </select></label>
        {link.directed && <p>One-way relationship carried over from the previous chart.</p>}
        {!!overlap.length && <p role="status">Overlapping relationship with a different status: {overlap.map(r => `${label(r.from)} ${r.directed?"→":"↔"} ${label(r.to)} · ${DIPLOMACY_STYLES[r.status].label}`).join("; ")}. Both can be saved.</p>}
        <button disabled={!link.from || !link.to}>{existing?"Apply link changes":"Add link"}</button>
        {existing && <button type="button" onClick={() => {
          update({...data,relations:data.relations.filter(r => r !== existing)});
          setEditing(null);setLink(blankLink);
        }}>Remove link</button>}
      </form>
      <section className="opsCard">
        <h2>Recorded relationships</h2>
        <ul>{data.relations.map(r => <li key={JSON.stringify([r.from,r.to])}><button type="button" onClick={() => editLink(r)}>{label(r.from)} {r.directed?"→":"↔"} {label(r.to)} · {DIPLOMACY_STYLES[r.status].label} · {diplomacyScope(r)}</button></li>)}</ul>
      </section>
    </fieldset>}
  </div>;
}
