"use client";
// Port Battles: pick a battle, sign up, and (for officers) build the confirmed fleet.
// The board is deliberately simple: everyone who signed up on the left (names only), and the confirmed fleet as one
// vertical list grouped by ship. Officers drag a name across (or press +), change ships in place, and click the
// Flare and Horn chips to hand out those duties.
import {useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {api,fmt,rateLabel} from './port-battles/helpers';
import {CreateBattle,ManageBattleModal} from './port-battles/BattleForms';
import {RoleSignup} from './port-battles/RoleSignup';
import {EditSignup} from './port-battles/EditSignup';
import {PB_ROLES,computeAlliedInfluence,normalizeIgn,pbRoleOrder,portBattleSignupGuildTags,resolveCatalogueGuild} from '@bom/shared';
import CancelPortBattle from './CancelPortBattle';
import PortBattleInvitations from './PortBattleInvitations';
import PBReportEditor from './PBReportEditor';
import AllianceWebhooks from './port-battles/AllianceWebhooks';
import styles from './PortBattlesModern.module.css';

type Props={mapData?:any;initialBattles:any[];ports:any[];catalogue:any;builds:any[];admin:boolean;admiralty:boolean;signupAllowed:boolean;viewer:{id:string;name:string};initialConfig?:any;initialRatings?:Record<string,string>};

function battleGuildLabel(battle:any,guilds:any[]){
 const allies=new Set(portBattleSignupGuildTags(guilds).map(tagKey));
 const participants=[battle.attacker,battle.defender].map(value=>{
  const reference=String(value??'').trim();
  return tagKey(resolveCatalogueGuild(guilds,reference)?.tag??reference);
 });
 const tags=[...new Set(participants.filter(tag=>allies.has(tag)))];
 return tags.join(' / ')||tagKey(battle.signup_guild)||'BOM';
}

const tagKey=(v:any)=>String(v??'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
const inFleet=(s:any)=>Boolean(s.confirmed_ship||s.fleet_pending);
/** Mirrors the API: the tag in the name decides; older signups without a guild tag count as BOM when tied to a Discord account. */
const isBom=(s:any)=>{const t=tagKey(String(s.display_name??'').match(/^\s*[\[(【]\s*([A-Za-z0-9]{2,6})\s*[\])】]/)?.[1]);return t?t==='BOM':s.guild_tag?tagKey(s.guild_tag)==='BOM':Boolean(s.user_id);};
const byName=(a:any,b:any)=>String(a.display_name).localeCompare(String(b.display_name));
/** "[DED] SaltyBall" → DED. The tag in a captain's name is the guild they actually fly for. */
const TAG_PREFIX=/^\s*[\[(【]\s*([A-Za-z0-9]{2,6})\s*[\])】]\s*/;
const nameTag=(s:any)=>tagKey(String(s.display_name??'').match(TAG_PREFIX)?.[1]);
const bareName=(s:any)=>String(s.display_name??'').replace(TAG_PREFIX,'').trim()||String(s.display_name??'');
/** The guild a captain flies for: the tag in their name, else their signup's guild, else BOM for Discord members, else a guest. */
const guildOf=(s:any)=>nameTag(s)||(s.guild_tag&&tagKey(s.guild_tag)!=='ALLY'?tagKey(s.guild_tag):'')||(tagKey(s.guild_tag)==='ALLY'?'ALLY':s.user_id?'BOM':'GUEST');
/** Every captain shown the same way, "[TAG] Name" (guests and unknown allies without a tag). */
const shownName=(s:any)=>{const g=guildOf(s);return g==='GUEST'||g==='ALLY'?bareName(s):`[${g}] ${bareName(s)}`;};
const guildLabel=(tag:string)=>tag==='GUEST'?'Guests':tag==='ALLY'?'Allies':tag;
const AWAITING='Awaiting role';
const RATINGS=['S+','S','A','B','C','D','F','F-'];
/** Ratings are stored per player: Discord members by user ID, name-only guests by normalized IGN. */
const playerKey=(s:any)=>{if(s.user_id)return String(s.user_id);const raw=String(s.guest_name??s.display_name??'');return `guest:${normalizeIgn(raw)||raw.trim().toLowerCase()}`;};

export default function PortBattlesDashboard(p:Props){
 const params=useSearchParams();
 const [battles,setBattles]=useState(p.initialBattles),[selected,setSelected]=useState(params.get('battle')??p.initialBattles[0]?.id??''),[detail,setDetail]=useState<any>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[query,setQuery]=useState('');
 const [create,setCreate]=useState(params.get('schedule')==='1'||params.get('new')==='1'),[signup,setSignup]=useState(false),[manage,setManage]=useState(false),[editSchedule,setEditSchedule]=useState(false),[guest,setGuest]=useState(false);
 const [drag,setDrag]=useState<{id:string,from:'list'|'fleet'}|null>(null),[ratings,setRatings]=useState<Record<string,string>>(p.initialRatings??{}),[editing,setEditing]=useState<any>(null);
 const selectedRef=useRef(selected),locked=useRef(false);selectedRef.current=selected;

 const b=detail?.battle?.id===selected?detail.battle:battles.find(x=>x.id===selected);
 const config=p.initialConfig??{},schedulerTags:string[]=config.schedulerTags??[];
 const officer=p.admin&&!config.pbOnly,manager=officer||(detail?.battle?.id===selected&&detail.manager===true);
 const canSchedule=officer||schedulerTags.length>0;
 const guilds=config.guilds??[];
 const webhookTags=officer?portBattleSignupGuildTags(guilds).filter(tag=>tagKey(tag)!=='BOM'):schedulerTags;
 const editable=manager&&b&&['OPEN','CLOSED'].includes(b.status);
 // Captains sign up for roles, and officers place each one in the fleet under a role (stored where the ship used to be).
 const ships:string[]=[...PB_ROLES];
 const rows:any[]=detail?.battle?.id===selected?detail.signups??[]:[],self=rows.find((s:any)=>s.user_id===p.viewer.id);

 const pendingRatings=useRef<Record<string,{value:string,timer:any}>>({});
 const loadRatings=useCallback(()=>api('/player-ratings').then((server:Record<string,string>)=>{const n={...server};for(const [k,p] of Object.entries(pendingRatings.current)){if(p.value)n[k]=p.value;else delete n[k];}setRatings(n);}).catch(()=>{}),[]);
 async function load(id=selected){const [list,d]=await Promise.all([api('/port-battles'),id?api(`/port-battles/${id}`):Promise.resolve(null),...(officer?[loadRatings()]:[])]);setBattles(list);if(selectedRef.current===id)setDetail(d);}
 async function perform(fn:()=>Promise<void>){if(locked.current)return;locked.current=true;setBusy(true);setError('');try{await fn();}catch(e:any){setError(e.message);if(e.status===409)await load().catch(()=>{});}finally{locked.current=false;setBusy(false);}}
 useEffect(()=>{setDetail(null);void load(selected).catch(e=>setError(e.message));const timer=setInterval(()=>{if(!locked.current)void load(selected).catch(()=>{});},20000);return()=>clearInterval(timer);},[selected]);
 useEffect(()=>{if(params.get('battle'))setSelected(params.get('battle')!);},[params]);
 // Officers only: their private S+ … F- Rating for each player.
  // Ratings: one click moves a player one step down (S+ → S → … → F-, then back round to S+); right-click clears it.
  // The change shows at once and is saved after a short pause, so clicking through several steps sends one save.
  useEffect(()=>{if(officer)void loadRatings();},[officer,loadRatings]);
  function ratingFor(s:any):string|undefined{
   const k=playerKey(s);if(ratings[k])return ratings[k];
   const raw=String(s.guest_name??s.display_name??'').trim().toLowerCase();
   if(!s.user_id&&raw&&ratings[`guest:${raw}`])return ratings[`guest:${raw}`];
   const ign=normalizeIgn(s.display_name??s.guest_name);
   if(ign&&ratings[`guest:${ign}`])return ratings[`guest:${ign}`];
   return undefined;
  }
  function setRating(s:any,rating:string){const key=playerKey(s);setRatings(g=>{const n={...g};if(rating)n[key]=rating;else delete n[key];return n;});
   const prev=pendingRatings.current[key];if(prev)clearTimeout(prev.timer);
   const timer=setTimeout(async()=>{try{await api('/player-ratings',{method:'PUT',body:JSON.stringify({playerKey:key,rating:rating||null})});}catch(e:any){setError(e.message);}finally{if(pendingRatings.current[key]?.timer===timer)delete pendingRatings.current[key];void loadRatings();}},400);
   pendingRatings.current[key]={value:rating,timer};}
  const nextRating=(r?:string)=>r?RATINGS[(RATINGS.indexOf(r)+1)%RATINGS.length]:RATINGS[0];
  // Live board: any change to a battle or a Rating, by anyone, reloads the open board straight away.
  useEffect(()=>{let es:EventSource|null=null;try{es=new EventSource('/api/internal/wosb-events');}catch{return;}
   es.onmessage=ev=>{try{const m=JSON.parse(ev.data);if(m.kind==='ratings'){if(officer)void loadRatings();return;}if(!m.battleId||m.battleId===selectedRef.current||!selectedRef.current){if(!locked.current)void load(selectedRef.current).catch(()=>{});}else void api('/port-battles').then(setBattles).catch(()=>{});}catch{}};
   return()=>es?.close();},[officer,loadRatings]);
 const ratingBadge=(s:any)=>{if(!officer)return null;const r=ratingFor(s);return <button type="button" className={styles.rating} data-rating={r??''} aria-label={`Rating for ${s.display_name}: ${r??'none'}. Click for the next one down; right-click to clear.`} title={r?`Rating ${r} — click for ${nextRating(r)}, right-click to clear (officers only)`:'No Rating — click to rate S+ (officers only)'} onMouseDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();e.preventDefault();setRating(s,nextRating(r));}} onContextMenu={e=>{e.preventDefault();e.stopPropagation();if(r)setRating(s,'');}}>{r??'–'}</button>;};

 async function assign(s:any,body:any){await api(`/port-battles/${b.id}/assignments/${s.id}`,{method:'PUT',body:JSON.stringify({assignmentVersion:s.assignment_version,...body})});await load();}
 /** Into the fleet under the captain's first-choice role; officers can change it after. */
 function addToFleet(s:any){const ship=(s.ships??[]).find((x:string)=>ships.includes(x))??null;return perform(()=>assign(s,{confirmedShip:ship,pendingShip:!ship,status:s.signup_status==='LATE'?'LATE':'ATTENDING'}));}
 const removeFromFleet=(s:any)=>perform(()=>assign(s,{confirmedShip:null,pendingShip:false,status:s.signup_status==='LATE'?'LATE':'ATTENDING'}));
 const setShip=(s:any,ship:string)=>perform(()=>assign(s,{confirmedShip:ship||null,pendingShip:!ship}));
 const toggleFlare=(s:any)=>perform(()=>assign(s,{flareDuty:s.flare_duty?null:'Gold Flare'}));
 function toggleHorn(s:any){
  if(s.horn_duty)return perform(()=>assign(s,{hornDuty:null}));
  const taken=new Set(fleet.map((x:any)=>x.horn_duty).filter(Boolean));
  return perform(()=>assign(s,{hornDuty:!taken.has('Primary Horn')?'Primary Horn':!taken.has('Secondary Horn')?'Secondary Horn':'Primary Horn'}));
 }
 function dropOn(target:'list'|'fleet'){
  if(!drag||!editable)return;const s=rows.find((x:any)=>x.id===drag.id);setDrag(null);if(!s)return;
  if(target==='fleet'&&!inFleet(s))void addToFleet(s);
  if(target==='list'&&inFleet(s))void removeFromFleet(s);
 }

 const fleet=rows.filter(inFleet);
 const signedUp=rows.filter((s:any)=>String(s.display_name).toLowerCase().includes(query.toLowerCase()));
 const available=signedUp.filter((s:any)=>!['WAITLIST','TENSIONING'].includes(s.signup_status)).sort((a:any,c:any)=>Number(inFleet(a))-Number(inFleet(c))||byName(a,c));
 // Grouped by guild: the guild hosting this battle first, then the other guilds A–Z, guests last.
 const host=tagKey(b?.signup_guild||'BOM'),groups=[...new Set<string>(available.map(guildOf))].sort((x,y)=>Number(y===host)-Number(x===host)||Number(x==='GUEST')-Number(y==='GUEST')||x.localeCompare(y));
 const waitlist=signedUp.filter((s:any)=>s.signup_status==='WAITLIST').sort(byName),tensioning=signedUp.filter((s:any)=>s.signup_status==='TENSIONING').sort(byName);
 // The fleet, one column, grouped by role in a fixed order: Heavy, Heavy, Heavy, then Combat… unplaced captains last.
 const lineup=[...fleet].sort((a:any,c:any)=>(a.confirmed_ship?pbRoleOrder(a.confirmed_ship):99)-(c.confirmed_ship?pbRoleOrder(c.confirmed_ship):99)||String(a.confirmed_ship??'').localeCompare(String(c.confirmed_ship??''))||byName(a,c));
 // In Another PB: in the fleet of a battle starting within 2 hours of this one. Clicking it (BOM officers) moves them
 // here and leaves them signed up on the other battle's Standby list.
 const otherChip=(s:any)=>s.in_other_pb?<button type="button" className={styles.otherPb} disabled={!officer||busy||!editable} title={officer&&editable?`In the ${s.in_other_pb.portName} fleet. Click to move them to this battle.`:`In the ${s.in_other_pb.portName} fleet`} onClick={()=>{if(window.confirm(`Move ${s.display_name} to ${b.port_name}?\n\nThey'll leave the ${s.in_other_pb.portName} fleet and stay signed up there on Standby.`))void perform(async()=>{await api(`/port-battles/${b.id}/claim/${s.id}`,{method:'POST'});await load();setNotice(`${s.display_name} moved here from ${s.in_other_pb.portName}.`);});}}>In Another PB</button>:null;
 const roleHint=(s:any)=>(s.ships??[]).filter((r:string)=>ships.includes(r)).length?<small className={styles.roleHint}>{(s.ships??[]).filter((r:string)=>ships.includes(r)).join(' · ')}</small>:null;
 const reserved=Number(b?.team_size)===20&&tagKey(b?.defender)==='BOM'?10:0,bomInFleet=fleet.filter(isBom).length;
 const alliedInfluence=b&&detail?.battle?.id===b.id?computeAlliedInfluence(b,rows,config.diplomacy,guilds):null;

 // Officers can open anyone's signup to change their roles and status, or remove it.
 const editChip=(s:any)=>editable?<button type="button" className={styles.nameEdit} disabled={busy} aria-label={`Edit ${s.display_name}'s signup`} title="Edit signup" onClick={()=>setEditing(s)}>Edit</button>:null;
 const nameItem=(s:any)=>{const confirmed=inFleet(s);return <li key={s.id} className={confirmed?styles.nameConfirmed:undefined} draggable={!!editable&&!busy&&!confirmed} onDragStart={e=>{setDrag({id:s.id,from:'list'});e.dataTransfer.setData('text/plain',s.id);e.dataTransfer.effectAllowed='move';}} onDragEnd={()=>setDrag(null)}>
  {ratingBadge(s)}<span className={styles.nameText}>{shownName(s)}{roleHint(s)}</span>{otherChip(s)}{editChip(s)}
  {confirmed?<span className={styles.nameMark} aria-label="In the confirmed fleet">✓</span>:editable&&!['WAITLIST','TENSIONING'].includes(s.signup_status)&&<button className={styles.nameAdd} disabled={busy} aria-label={`Add ${s.display_name} to the confirmed fleet`} title="Add to the confirmed fleet" onClick={()=>void addToFleet(s)}>+</button>}
 </li>;};

 function slot(s:any,i:number){
  const ship=s.confirmed_ship||'',newGroup=i===0||(lineup[i-1].confirmed_ship||'')!==ship,hornLabel=s.horn_duty?`${s.horn_duty} (click to remove)`:'Give the horn';
  return <li key={s.id} className={`${styles.slot} ${newGroup&&i>0?styles.slotBreak:''}`} draggable={!!editable&&!busy} onDragStart={e=>{setDrag({id:s.id,from:'fleet'});e.dataTransfer.setData('text/plain',s.id);e.dataTransfer.effectAllowed='move';}} onDragEnd={()=>setDrag(null)}>
   <span className={styles.slotName}>{ratingBadge(s)}<span>{shownName(s)}</span>{s.late_minutes?<small> +{s.late_minutes}m</small>:null}{otherChip(s)}{editChip(s)}</span>
   {editable?<select className={styles.slotShip} aria-label={`Role for ${s.display_name}`} disabled={busy} value={ship} onChange={e=>void setShip(s,e.target.value)}><option value="">{AWAITING}…</option>{ships.map(v=><option key={v}>{v}</option>)}</select>:<span className={styles.slotShip}>{ship||AWAITING}</span>}
   <span className={styles.slotDuties}>
    {editable?<>
     <button className={styles.duty} aria-pressed={Boolean(s.flare_duty)} disabled={busy||!ship} title={s.flare_duty?'Gold flare (click to remove)':ship?'Give the gold flare':'Choose a role first'} aria-label={`Gold flare for ${s.display_name}`} onClick={()=>void toggleFlare(s)}>Flare</button>
     <button className={styles.duty} aria-pressed={Boolean(s.horn_duty)} disabled={busy||!ship} title={ship?hornLabel:'Choose a role first'} aria-label={`Horn for ${s.display_name}`} onClick={()=>void toggleHorn(s)}>Horn</button>
    </>:<>
     {s.flare_duty&&<span className={styles.duty} aria-pressed="true" title="Gold flare">Flare</span>}
     {s.horn_duty&&<span className={styles.duty} aria-pressed="true" title={s.horn_duty}>Horn</span>}
    </>}
   </span>
   {editable&&<button className={styles.slotRemove} disabled={busy} aria-label={`Take ${s.display_name} out of the fleet`} title="Back to the signup list" onClick={()=>void removeFromFleet(s)}>✕</button>}
  </li>;
 }

 return <div className={styles.experience}>
  <header className={styles.hero}><div><span className={styles.kicker}>Fleet command</span><h1>Port Battles</h1><p>Plan the fleet. Place the captains. Lead the fight.</p></div><div className={styles.actions}>{canSchedule&&<button className={styles.scheduleButton} onClick={()=>setCreate(true)}>+ Schedule Battle</button>}</div></header>
  <nav className={styles.battles} aria-label="Select Port Battle">{battles.map(x=><button key={x.id} aria-pressed={selected===x.id} onClick={()=>setSelected(x.id)}><span className={styles.battleTag}>{battleGuildLabel(x,guilds)}</span><strong>{x.port_name}</strong><small>{rateLabel(x.rate)} · {fmt(x.starts_at)}</small></button>)}</nav>
  {error&&<p className={styles.error} role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {!b?<section className={styles.empty}><h2>No active Port Battles</h2><p>Scheduled battles will appear here.</p></section>:<>
   <section className={styles.summary}><div><h2>{b.port_name}</h2><p>{b.attacker} <span>vs</span> {b.defender} · {rateLabel(b.rate)} · {fmt(b.starts_at)}</p><small>Signups automatically close and clear from this sheet 60 minutes after battle start if no AAR has been submitted.</small></div><div className={styles.count}><b>{fleet.length}</b><span>confirmed / {b.team_size}</span></div></section>
   <div className={styles.toolbar}>
    {p.signupAllowed&&b.status==='OPEN'&&detail?.battle?.id===b.id&&!self&&<button className="goldButton" onClick={()=>setSignup(true)}>Sign up</button>}
    {editable&&<><button className="outlineButton" onClick={()=>setGuest(true)}>Manually Add Guests/Members</button><button className="outlineButton" onClick={()=>setManage(true)}>Manage/Edit Battle</button><CancelPortBattle battle={b} onChanged={()=>{setDetail(null);void load('');setSelected('');}}/></>}
    <button className="outlineButton" disabled={busy} onClick={()=>void perform(()=>load())}>Refresh</button>
   </div>
   {detail&&alliedInfluence&&alliedInfluence.allies.length>0&&(
    <div className={styles.alliedBar} aria-label={`Allied guilds needing ${alliedInfluence.minRequired} members in fleet for influence (${alliedInfluence.ownerTag} battle)`}>
     <span className={styles.alliedLabel}>Allied influence ({alliedInfluence.minRequired} min)</span>
     {alliedInfluence.allies.map(a=>(
      <span
       key={a.tag}
       className={styles.alliedPill}
       data-state={a.qualified?'full':a.inFleet>0||a.signedUp>=a.minRequired?'partial':'empty'}
       title={`${a.tag}: ${a.inFleet} in fleet · ${a.signedUp} signed up (${a.minRequired} in fleet required for guild influence)`}
      >
       {a.tag} {a.inFleet}/{a.minRequired}
      </span>
     ))}
    </div>
   )}
   {detail&&<div className={styles.board}>
    <aside className={styles.pool} onDragOver={e=>{if(editable&&drag?.from==='fleet')e.preventDefault();}} onDrop={e=>{e.preventDefault();dropOn('list');}}>
     <header><h3>Available for Fleet</h3><span>{rows.length}</span></header>
     {rows.length>8&&<input type="search" aria-label="Find a captain" placeholder="Find a captain…" value={query} onChange={e=>setQuery(e.target.value)}/>}
     {/* One group per guild, host first, each behind a thin divider with its tag and count. */}
     {groups.map(g=>{const list=available.filter((s:any)=>guildOf(s)===g);return <section key={g} className={styles.guildGroup}><div className={styles.guildDivider}><span>{guildLabel(g)}{g===host&&<em>Host</em>}</span><b>{list.length}</b></div><ol className={styles.names}>{list.map(nameItem)}</ol></section>;})}
     {waitlist.length>0&&<><h4 className={styles.namesHead}>Standby</h4><ol className={styles.names}>{waitlist.map(nameItem)}</ol></>}
     {tensioning.length>0&&<><h4 className={styles.namesHead}>Tensioning</h4><ol className={styles.names}>{tensioning.map(nameItem)}</ol></>}
     {!rows.length&&<p className={styles.hint}>No one has signed up yet.</p>}
    </aside>
    <section className={styles.fleet} onDragOver={e=>{if(editable&&drag?.from==='list')e.preventDefault();}} onDrop={e=>{e.preventDefault();dropOn('fleet');}}>
     <header><h3>Fleet <span className={styles.fleetCount}>{fleet.length} / {b.team_size}</span></h3>
      {reserved>0&&<span className={styles.reserve} data-full={bomInFleet>=reserved||undefined} title="BOM is defending this 20v20, so 10 of the 20 places are kept for BOM captains.">BOM {Math.min(bomInFleet,reserved)} / {reserved}</span>}
     </header>
     {lineup.length?<ol className={styles.lineup}>{lineup.map(slot)}</ol>:<p className={styles.dropzone}>{editable?'Drag names here, or press + next to a name.':'No captains confirmed yet.'}</p>}
    </section>
   </div>}
   {officer&&b.status==='OPEN'&&<PortBattleInvitations battleId={b.id}/>}
  </>}
  {(officer||webhookTags.length>0)&&<details><summary>Alliance Discord webhooks</summary><AllianceWebhooks tags={webhookTags}/></details>}
  {create&&canSchedule&&<CreateBattle activeBattles={battles} ports={config.ports??p.ports} guilds={guilds} ownerTags={officer?undefined:schedulerTags} gameTimeOffsetMinutes={Number(config.gameTimeOffsetMinutes??60)} onClose={()=>setCreate(false)} onSubmit={v=>void perform(async()=>{const r=await api('/port-battles',{method:'POST',body:JSON.stringify(v)});setCreate(false);setBattles(await api('/port-battles'));setSelected(r.id);})}/>}
  {signup&&b&&<RoleSignup battles={battles} focusId={b.id} viewerId={p.viewer.id} viewerName={p.viewer.name} onClose={()=>setSignup(false)} onDone={msg=>{setSignup(false);setNotice(msg);void load();}}/>}
  {manage&&b&&<div className="modalBackdrop"><section className={`panel ${styles.manageDialog}`}><div className={styles.actions}><h2>Manage/Edit Battle · {b.port_name}</h2><button onClick={()=>setManage(false)}>Close</button></div><PBReportEditor battleId={b.id} onChanged={()=>void load()}/><button onClick={()=>{setManage(false);setEditSchedule(true);}}>Edit schedule & battle details</button></section></div>}
  {editSchedule&&b&&<ManageBattleModal battle={{...b,review:detail?.review??undefined}} ports={config.ports??p.ports} guilds={config.guilds??[]} gameTimeOffsetMinutes={Number(config.gameTimeOffsetMinutes??60)} allowOwnerChange={officer} onClose={()=>setEditSchedule(false)} onSave={v=>void perform(async()=>{await api(`/port-battles/${b.id}`,{method:'PATCH',body:JSON.stringify({...v,revision:b.revision})});setEditSchedule(false);await load();})}/>}
  {editing&&b&&<EditSignup battleId={b.id} signup={editing} name={shownName(editing)} onClose={()=>setEditing(null)} onDone={msg=>{setEditing(null);setNotice(msg);void load();}}/>}
  {guest&&b&&<PBGuestDialog searchDiscord={officer} battle={b} ships={ships} onClose={()=>setGuest(false)} onSave={v=>void perform(async()=>{await api(`/port-battles/${b.id}/manager-signup`,{method:'POST',body:JSON.stringify(v)});setGuest(false);await load();})}/>}
 </div>;
}

function PBGuestDialog({battle,ships,onClose,onSave,searchDiscord=true}:{searchDiscord?:boolean;battle:any;ships:string[];onClose:()=>void;onSave:(v:any)=>void}){
 const [members,setMembers]=useState<any[]>([]),[search,setSearch]=useState(''),[user,setUser]=useState(''),[name,setName]=useState(''),[ship,setShip]=useState(''),[error,setError]=useState('');
 useEffect(()=>{if(searchDiscord)void api(`/port-battles/${battle.id}/invitations`).then(x=>setMembers(x.members??[])).catch(e=>setError(e.message));},[battle.id,searchDiscord]);
 return <div className="modalBackdrop"><form className="panel pbModal" onSubmit={e=>{e.preventDefault();onSave({name,role:ship,...(user?{userId:user}:{})});}}>
  <h2>Manually Add Guests/Members</h2>
  <p>{searchDiscord?'Enter a guest name, or search the server to link a Discord member.':'Add someone from your guild by captain name.'}</p>
  {searchDiscord&&<label>Search Discord<input value={search} placeholder="Name or username" onChange={e=>setSearch(e.target.value)}/></label>}
  {search&&members.filter(m=>`${m.name} ${m.username}`.toLowerCase().includes(search.toLowerCase())).slice(0,12).map(m=><button type="button" key={m.userId} onClick={()=>{setUser(m.userId);setName(m.name);setSearch('');}}>{m.name} · {m.username}</button>)}
  <label>Captain / guest name<input required maxLength={100} value={name} onChange={e=>{setName(e.target.value);setUser('');}}/></label>
  {user&&<p>Linked Discord member <button type="button" onClick={()=>setUser('')}>Unlink</button></p>}
  <label>Role<select required value={ship} onChange={e=>setShip(e.target.value)}><option value="">Choose a role</option>{ships.map(s=><option key={s}>{s}</option>)}</select></label>
  {error&&<p role="alert">{error}</p>}
  <button>Add to fleet</button><button type="button" onClick={onClose}>Cancel</button>
 </form></div>;
}
