import {guildReference} from './guildCatalogue.js';
export const DIPLOMACY_FACTIONS = ['Pirate', 'Trader', 'Kai & Severia', 'Spain', 'Antilia'] as const;
export type DiplomacyFaction = typeof DIPLOMACY_FACTIONS[number];
export const DIPLOMACY_STYLES = {
 ALLIED: { label: 'Allied', color: '#60dac2', dash: undefined },
 UNOFFICIALLY_ALLIED: { label: 'Unofficially Allied', color: '#ffcf75', dash: '10 6' },
 HOSTILE: { label: 'Hostile', color: '#ff8c88', dash: '16 4 3 4' },
 NEUTRAL: { label: 'Neutral', color: '#b4c3d2', dash: '2 6' },
 NAP: { label: 'Non-aggression pact', color: '#c9abf2', dash: '6 4 2 4' },
} as const;
export type DiplomacyStatus = keyof typeof DIPLOMACY_STYLES;
export type DiplomacyGuild = { tag: string; reference?: string; name?: string; faction?: string; aliases?: string[] };
export type DiplomacyRelation = {from:string;to:string;status:DiplomacyStatus;directed:boolean};
export type Diplomacy={trackedGuilds:string[];guildFactions?:Record<string,DiplomacyFaction>;alliances:{id:string;name:string;color:string}[];memberships:{guildTag:string;allianceId:string}[];relations:DiplomacyRelation[]};
export const emptyDiplomacy=():Diplomacy=>({trackedGuilds:[],alliances:[],memberships:[],relations:[]});
/** Keep previously explicit memberships/treaties, never the automatically displayed catalogue. */
export function normalizeDiplomacy(input:any):Diplomacy {
 const d=input??{},memberships=Array.isArray(d.memberships)?d.memberships:[],relations=Array.isArray(d.relations)?d.relations:[];
 const trackedGuilds=Array.isArray(d.trackedGuilds)?d.trackedGuilds:[...new Set<string>([...memberships.map((m:any)=>m.guildTag),...relations.flatMap((r:any)=>[r.from,r.to].filter((s:any)=>typeof s==='string'&&s.startsWith('guild:')).map((s:string)=>s.slice(6)))].filter(Boolean))];
 return {trackedGuilds,guildFactions:d.guildFactions??{},alliances:(Array.isArray(d.alliances)?d.alliances:[]).map((a:any)=>({id:a.id,name:a.name,color:a.color})),memberships,relations};
}
export function validateDiplomacy(input:any,tags:string[]):Diplomacy {
 for(const key of ['trackedGuilds','alliances','memberships','relations'])if(!Array.isArray(input?.[key]))throw Error(`Missing ${key}`);
 const data:Diplomacy=normalizeDiplomacy(JSON.parse(JSON.stringify(input)));
 if(data.trackedGuilds.length>500||data.alliances.length>60||data.memberships.length>500||data.relations.length>500)throw Error('Diplomacy chart is too large');
 const resolve=(t:any)=>{if(typeof t!=='string')return undefined;if(tags.includes(t))return t;const matches=tags.filter(s=>s.toLowerCase()===t.toLowerCase());return matches.length===1?matches[0]:undefined;};
 const selected=new Set<string>();data.trackedGuilds=data.trackedGuilds.map(t=>{const canonical=resolve(t);if(!canonical||selected.has(canonical))throw Error('Choose each known guild once');selected.add(canonical);return canonical;});
 const alliances=new Set<string>();for(const row of data.alliances){
  if(!row||!/^[a-zA-Z0-9_-]{1,60}$/.test(row.id)||row.id==='__independent__'||alliances.has(row.id))throw Error('Use unique alliance IDs');alliances.add(row.id);
  if(typeof row.name!=='string'||!row.name.trim()||row.name.length>80)throw Error('Name must be 1–80 characters');row.name=row.name.trim();
  if(!/^#[a-f0-9]{6}$/i.test(row.color))throw Error('Use a six-digit hex color');
 }
 const factionOverrides=data.guildFactions;
 if(!factionOverrides||typeof factionOverrides!=='object'||Array.isArray(factionOverrides))throw Error('Invalid faction assignments');
 const validatedFactions=new Map<string,DiplomacyFaction>();
 for(const [ref,faction] of Object.entries(factionOverrides)){
  const canonical=resolve(ref);
  if(!canonical||!selected.has(canonical)||validatedFactions.has(canonical)||!DIPLOMACY_FACTIONS.includes(faction))throw Error('Choose a valid faction for a tracked guild');
  validatedFactions.set(canonical,faction);
 }
 data.guildFactions=Object.fromEntries(validatedFactions);
 const assigned=new Set<string>();for(const row of data.memberships){
  const tag=resolve(row?.guildTag),membership=JSON.stringify([tag,row?.allianceId]);
  if(!tag||!selected.has(tag)||!alliances.has(row.allianceId)||assigned.has(membership))throw Error('Choose each tracked guild and alliance membership once');
  row.guildTag=tag;assigned.add(membership);
 }
 const endpoints=new Set([...selected].map(t=>'guild:'+t).concat(data.alliances.map(a=>'alliance:'+a.id))),edges=new Set<string>(),mutual=new Set<string>(),pairs=new Set<string>();
 for(const row of data.relations){if(!row||!endpoints.has(row.from)||!endpoints.has(row.to)||row.from===row.to||!Object.hasOwn(DIPLOMACY_STYLES,row.status)||typeof row.directed!=='boolean')throw Error('Relationships must use tracked guilds or alliances');const pair=JSON.stringify([row.from,row.to].sort()),key=JSON.stringify([row.from,row.to]);if((row.directed&&(edges.has(key)||mutual.has(pair)))||(!row.directed&&pairs.has(pair)))throw Error('Duplicate or conflicting relationship');if(row.directed)edges.add(key);else mutual.add(pair);pairs.add(pair);}
 return data;
}

export function diplomacyFaction(ref:string, guild:DiplomacyGuild|undefined, data:Diplomacy) {
 const faction = (data.guildFactions?.[ref] ?? guild?.faction ?? '').trim().toLowerCase();
 switch (faction) {
  case 'pirate': case 'pirates': return 'Pirate';
  case 'trader': case 'trade union': return 'Trader';
  case 'kai & severia': return 'Kai & Severia';
  case 'spain': case 'español': case 'hispaniola': return 'Spain';
  case 'antilia': return 'Antilia';
  default: return 'Unassigned';
 }
}

export function diplomacyMemberships(data:Diplomacy, ref:string) {
 const ids = new Set(data.memberships.filter(m => m.guildTag === ref).map(m => m.allianceId));
 return data.alliances.filter(alliance => ids.has(alliance.id));
}

export function diplomacyScope(relation:DiplomacyRelation) {
 if (relation.from.startsWith('guild:') && relation.to.startsWith('guild:')) return 'Guild agreement';
 if (relation.from.startsWith('alliance:') && relation.to.startsWith('alliance:')) return 'Alliance relationship';
 return 'Guild–alliance agreement';
}

/** Check whether relations of different scope apply to any of the same ordered guild pairs. */
export function diplomacyOverlaps(data:Diplomacy, a:DiplomacyRelation, b:DiplomacyRelation) {
 if (a.status === b.status || diplomacyScope(a) === diplomacyScope(b)) return false;
 const members = (id:string) => new Set(id.startsWith('guild:') ? [id.slice(6)] :
  data.memberships.filter(m => m.allianceId === id.slice(9)).map(m => m.guildTag));
 const overlaps = (from:string,to:string,otherFrom:string,otherTo:string) => {
  const sources = members(otherFrom);
  const x = [...members(from)].filter(ref => sources.has(ref));
  const targets = members(otherTo);
  return [...members(to)].some(ref => targets.has(ref) && x.some(source => source !== ref));
 };
 return overlaps(a.from,a.to,b.from,b.to) || ((!a.directed || !b.directed) && overlaps(a.from,a.to,b.to,b.from));
}

/** A guild is a small circle; an alliance is a large one around its guilds. x and y are the center. */
export type DiplomacyNode = { id:string; label:string; x:number; y:number; r:number; color:string; detail:string; guild?:DiplomacyGuild; faction?:string };
export type DiplomacyLayout = { width:number; height:number; alliances:DiplomacyNode[]; guilds:DiplomacyNode[]; nodes:Map<string,DiplomacyNode>; independentTop:number|null };
/** The name of an alliance sits on top of its circle. */
export function allianceLabel(a:{label:string;x:number;y:number;r:number},width=Infinity){const text=truncate(a.label,34),w=[...text].length*8.4+24;return {text,w,h:26,x:Math.max(w/2+4,Math.min(width-w/2-4,a.x)),y:a.y-a.r};}
const GUILD_R=30, GAP=8, EDGE=26, TITLE=34;

/**
 * Alliances that share guilds overlap, and the shared guilds stand in the overlap. Everything is computed from the
 * chart alone, so the dashboard and the picture in Discord look the same.
 */
export function layoutDiplomacy(data:Diplomacy, catalogue:DiplomacyGuild[], width=1120):DiplomacyLayout {
 const known=new Map(catalogue.map(guild => [guildReference(guild),guild]));
 const order=data.alliances.map(a=>a.id),of=new Map<string,Set<string>>(data.trackedGuilds.map(ref=>[ref,new Set(data.memberships.filter(m=>m.guildTag===ref&&order.includes(m.allianceId)).map(m=>m.allianceId))]));
 const members=(id:string)=>data.trackedGuilds.filter(ref=>of.get(ref)!.has(id));
 const circles=data.alliances.map((a,i)=>({a,i,x:0,y:0,r:Math.max(66,22+GUILD_R*1.32*Math.sqrt(members(a.id).length)*1.12+GUILD_R*0.35)}));
 const allied=(m:string,n:string)=>data.relations.some(r=>r.status!=='HOSTILE'&&((r.from==='alliance:'+m&&r.to==='alliance:'+n)||(r.from==='alliance:'+n&&r.to==='alliance:'+m)));
 type Dot={ref:string;x:number;y:number;own:Set<string>};let dots:Dot[]=[];
 const inside=width-2*EDGE;
 // Rooms can be too tight for the guilds in them. Then the circles grow and everything is placed again.
 for(let attempt=0;attempt<9;attempt++){
  circles.forEach((c,i)=>{c.r*=attempt?1.09:1;const t=i/Math.max(1,circles.length)*Math.PI*2-Math.PI*0.85;c.x=Math.cos(t)*inside*0.32;c.y=Math.sin(t)*150;});
  for(let step=0;step<600;step++){
   for(const c of circles){c.y*=0.988;c.x*=0.998;}
   for(let i=0;i<circles.length;i++)for(let j=i+1;j<circles.length;j++){
    const p=circles[i]!,q=circles[j]!,shared=members(p.a.id).filter(ref=>of.get(ref)!.has(q.a.id)).length;
    const lens=Math.min(2*Math.min(p.r,q.r)*0.92,GUILD_R*2*Math.sqrt(shared)*1.12+18),want=shared?p.r+q.r-lens:p.r+q.r+(allied(p.a.id,q.a.id)?40:52);
    let dx=q.x-p.x,dy=q.y-p.y;const d=Math.hypot(dx,dy)||1;if(!shared&&d>=want)continue;
    const move=(want-d)/d*(shared?0.25:0.5);dx*=move;dy*=move;p.x-=dx;p.y-=dy;q.x+=dx;q.y+=dy;
   }
   for(const c of circles)c.x=Math.max(c.r-inside/2,Math.min(inside/2-c.r,c.x));
  }
  dots=data.trackedGuilds.filter(ref=>of.get(ref)!.size).map((ref,n)=>{
   const own=circles.filter(c=>of.get(ref)!.has(c.a.id)),t=n*2.39996,spread=own.length>1?6:Math.min(...own.map(c=>c.r))*0.6*Math.sqrt((n%7+1)/7);
   // Between two circles, the middle of the overlap lies on the line of their centers.
   const x=own.length===2?mid(own[0]!,own[1]!,'x'):own.reduce((v,c)=>v+c.x,0)/own.length,y=own.length===2?mid(own[0]!,own[1]!,'y'):own.reduce((v,c)=>v+c.y,0)/own.length;
   return {ref,own:of.get(ref)!,x:x+Math.cos(t)*spread,y:y+Math.sin(t)*spread};
  });
  let worst=0;
  for(let step=0;step<500;step++){
   worst=0;
   for(let i=0;i<dots.length;i++)for(let j=i+1;j<dots.length;j++){
    const p=dots[i]!,q=dots[j]!,want=GUILD_R*2+GAP;let dx=q.x-p.x,dy=q.y-p.y;const d=Math.hypot(dx,dy)||0.01;if(d>=want)continue;
    worst=Math.max(worst,want-d);const move=(want-d)/d/2;dx*=move;dy*=move;p.x-=dx;p.y-=dy;q.x+=dx;q.y+=dy;
   }
   for(const p of dots)for(const c of circles){
    const dx=p.x-c.x,dy=p.y-c.y,d=Math.hypot(dx,dy)||0.01,member=p.own.has(c.a.id),limit=member?c.r-GUILD_R-8:c.r+GUILD_R+6;
    if(member?d<=limit:d>=limit)continue;
    worst=Math.max(worst,Math.abs(d-limit));p.x=c.x+dx/d*limit;p.y=c.y+dy/d*limit;
   }
   for(const p of dots)for(const c of circles){
    const l=allianceLabel({label:c.a.name,x:c.x,y:c.y,r:c.r}),nx=Math.max(l.x-l.w/2,Math.min(l.x+l.w/2,p.x)),ny=Math.max(l.y-13,Math.min(l.y+13,p.y)),dx=p.x-nx,dy=p.y-ny,d=Math.hypot(dx,dy)||0.01;
    if(d<GUILD_R+3){worst=Math.max(worst,GUILD_R+3-d);const move=(GUILD_R+3-d)/d;p.x+=dx*move;p.y+=dy*move||0.5;}
   }
   if(worst<0.5)break;
  }
  if(worst<3)break;
 }
 const boxes=[...circles.map(c=>({x:c.x,y:c.y,r:c.r})),...dots.map(d=>({x:d.x,y:d.y,r:GUILD_R}))],left=Math.min(0,...boxes.map(b=>b.x-b.r)),right=Math.max(0,...boxes.map(b=>b.x+b.r)),top=Math.min(...boxes.map(b=>b.y-b.r)),bottom=Math.max(...boxes.map(b=>b.y+b.r));
 const full=Math.max(width,right-left+2*EDGE),ox=full/2-(left+right)/2,oy=boxes.length?EDGE+TITLE/2-top:0,round=(n:number)=>Math.round(n*10)/10;
 let height=boxes.length?oy+bottom+EDGE:EDGE;
 const node=(ref:string,x:number,y:number):DiplomacyNode=>{const guild=known.get(ref)??{tag:ref},own=diplomacyMemberships(data,ref);return {id:'guild:'+ref,label:guild.tag,x:round(x),y:round(y),r:GUILD_R,color:own[0]?.color??'#7d8b99',detail:own.map(a=>a.name).join(' · ')||'Independent',guild,faction:diplomacyFaction(ref,guild,data)};};
 const alliances=circles.map(({a,x,y,r}):DiplomacyNode=>{const n=members(a.id).length;return {id:'alliance:'+a.id,label:a.name,x:round(x+ox),y:round(y+oy),r:round(r),color:/^#[a-f0-9]{6}$/i.test(a.color)?a.color:'#7d8b99',detail:`${n} guild${n===1?'':'s'}`};});
 const guilds=dots.map(d=>node(d.ref,d.x+ox,d.y+oy)),free=data.trackedGuilds.filter(ref=>!of.get(ref)!.size).sort((a,b)=>a.localeCompare(b));
 let independentTop:number|null=null;
 if(free.length){
  independentTop=height;const cell=GUILD_R*2+GAP+6,per=Math.max(1,Math.floor((full-2*EDGE)/cell));
  free.forEach((ref,i)=>guilds.push(node(ref,EDGE+cell/2+(i%per)*cell,independentTop!+TITLE+cell/2+Math.floor(i/per)*cell)));
  height+=TITLE+Math.ceil(free.length/per)*cell+EDGE/2;
 }
 return {width:full,height:Math.ceil(height),alliances,guilds,nodes:new Map([...alliances,...guilds].map(n=>[n.id,n])),independentTop};
}
type Round={x:number;y:number;r:number};
/** The middle of the overlap of two circles, on one axis. */
function mid(p:Round,q:Round,axis:'x'|'y'){const d=Math.hypot(q.x-p.x,q.y-p.y)||1,t=((d-q.r)+p.r)/2/d;return p[axis]+(q[axis]-p[axis])*t;}

/** The alliances whose circle holds this point. A guild that is dropped there belongs to them. */
export const alliancesAt=(layout:DiplomacyLayout,x:number,y:number)=>layout.alliances.filter(a=>Math.hypot(x-a.x,y-a.y)<=a.r).map(a=>a.id.slice(9));

/** A link runs from edge to edge. Circles that overlap have no space between them, so theirs joins the names on top. */
export function diplomacyLine(from:DiplomacyNode,to:DiplomacyNode,parallel=false) {
 const d=Math.hypot(to.x-from.x,to.y-from.y)||1,over=d<from.r+to.r+4,lift=(n:DiplomacyNode)=>over&&!n.guild?n.y-n.r:n.y;
 const ax=from.x,ay=lift(from),bx=to.x,by=lift(to),dx=bx-ax,dy=by-ay,length=Math.hypot(dx,dy)||1,offset=parallel?6:0,ox=-dy/length*offset,oy=dx/length*offset;
 const start=over?(from.guild?from.r:0):from.r,end=over?(to.guild?to.r:0):to.r;
 return {x1:ax+dx/length*start+ox,y1:ay+dy/length*start+oy,x2:bx-dx/length*end+ox,y2:by-dy/length*end+oy};
}
/** The largest text size at which a tag fits into its circle. */
export const guildTagSize=(tag:string)=>Math.max(8,Math.min(15,Math.round(52/(Math.max(1,[...tag].length)*0.68)*10)/10));

const xml=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const truncate=(value:string,max:number)=>value.length>max?value.slice(0,max-1)+'…':value;

/** The picture for Discord, with the same circles as the dashboard. */
export function allianceChartSvg(input:Diplomacy,guilds:DiplomacyGuild[]) {
 const data=normalizeDiplomacy(input),chart=layoutDiplomacy(data,guilds),{width,nodes}=chart,TOP=84;
 const markers=Object.entries(DIPLOMACY_STYLES).map(([status,style])=>`<marker id="arrow-${status}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><polygon points="0,0 8,4 0,8" fill="${style.color}"/></marker>`).join('');
 const lines=data.relations.map(r=>{
  const from=nodes.get(r.from),to=nodes.get(r.to),style=DIPLOMACY_STYLES[r.status];
  if(!from||!to||!style)return '';
  const {x1,y1,x2,y2}=diplomacyLine(from,to,data.relations.some(other=>other.from===r.to&&other.to===r.from));
  return `<g data-treaty-from="${xml(r.from)}" data-treaty-to="${xml(r.to)}"><title>${xml(from.label)} ${r.directed?'→':'↔'} ${xml(to.label)}: ${r.status} · ${r.directed?'One-way':'Mutual'}</title><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${style.color}" stroke-width="3" stroke-dasharray="${style.dash??'none'}" ${r.directed?`marker-end="url(#arrow-${r.status})"`:''}/></g>`;
 }).join('');
 const circles=chart.alliances.map(a=>`<circle cx="${a.x}" cy="${a.y}" r="${a.r}" fill="${a.color}" fill-opacity="0.16" stroke="${a.color}" stroke-width="2.5"/>`).join('');
 const names=chart.alliances.map(a=>{const l=allianceLabel(a,width);return `<g><title>${xml(a.label)} · ${xml(a.detail)}</title><rect x="${l.x-l.w/2}" y="${l.y-13}" width="${l.w}" height="26" rx="13" fill="#0d1b26" stroke="${a.color}" stroke-width="2"/><text x="${l.x}" y="${l.y+5}" text-anchor="middle" fill="#f4f8fb" font-size="13.5" font-weight="700">${xml(l.text)}</text></g>`;}).join('');
 const dots=chart.guilds.map(g=>`<g data-member="${xml(g.id.slice(6))}"><title>${xml(g.guild?.name?`${g.label} · ${g.guild.name}`:g.label)} · ${xml(g.detail)}</title><circle cx="${g.x}" cy="${g.y}" r="${g.r}" fill="#0c1824" stroke="${g.color}" stroke-width="2"/><text x="${g.x}" y="${g.y+5}" text-anchor="middle" fill="#f4f8fb" font-size="${guildTagSize(g.label)}" font-weight="700">${xml(g.label)}</text></g>`).join('');
 const legend=Object.values(DIPLOMACY_STYLES).filter(s=>data.relations.some(r=>DIPLOMACY_STYLES[r.status]===s)).map((style,i)=>{
  const x=30+i*210;
  return `<line x1="${x}" y1="65" x2="${x+30}" y2="65" stroke="${style.color}" stroke-width="3" stroke-dasharray="${style.dash??'none'}"/><text x="${x+38}" y="69" fill="#dce8ef" font-size="13">${style.label}</text>`;
 }).join('');
 const height=nodes.size?TOP+chart.height:170,free=chart.independentTop===null?'':`<text x="26" y="${chart.independentTop+22}" fill="#b9cbd6" font-size="15" font-weight="700">Independent</text>`;
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${markers}</defs><rect width="100%" height="100%" fill="#0d1b26"/><g font-family="DejaVu Sans, sans-serif"><text x="30" y="38" fill="#f4d49b" font-size="25" font-weight="700">WoSB Guilds &amp; Alliances</text>${legend}${nodes.size?'':'<text x="30" y="125" fill="#e3f4ff" font-size="20">No guilds or alliances tracked. Add them in the dashboard.</text>'}<g transform="translate(0 ${TOP})">${circles}<g data-external-treaties="true">${lines}</g>${dots}${names}${free}</g></g></svg>`;
}
