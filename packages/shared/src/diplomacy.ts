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

type Box = { x:number; y:number; width:number; height:number };
export type DiplomacyNode = Box & { id:string; label:string; detail?:string; color?:string; guild?:DiplomacyGuild };
export const DIPLOMACY_CHART_WIDTH = 1120;

export function layoutDiplomacy(data:Diplomacy, catalogue:DiplomacyGuild[]) {
 const width = DIPLOMACY_CHART_WIDTH;
 const nodes = new Map<string,DiplomacyNode>();
 const groups: (Box & {label:string})[] = [];
 const guilds = new Map(catalogue.map(guild => [guildReference(guild),guild]));
 data.alliances.forEach((alliance,index) => {
  const id = 'alliance:' + alliance.id;
  nodes.set(id,{id,label:alliance.name,detail:`${data.memberships.filter(m => m.allianceId === alliance.id).length} guilds`,
   color:alliance.color,x:30+(index%4)*272,y:90+Math.floor(index/4)*75,width:244,height:53});
 });
 let top = 100 + Math.ceil(data.alliances.length/4)*75;
 const roster = data.trackedGuilds.map(ref => ({ref,guild:guilds.get(ref)??{tag:ref},faction:diplomacyFaction(ref,guilds.get(ref),data)}))
  .sort((a,b) => a.guild.tag.localeCompare(b.guild.tag));
 const factions = [...DIPLOMACY_FACTIONS,...(roster.some(g => g.faction === 'Unassigned') ? ['Unassigned'] : [])];
 for(let start=0;start<factions.length;start+=3) {
  let rowHeight=100;
  factions.slice(start,start+3).forEach((faction,index) => {
   const members = roster.filter(g => g.faction === faction);
   const x = 22+index*365, height = Math.max(100,54+Math.ceil(members.length/2)*81);
   groups.push({label:faction,x,y:top,width:346,height});
   rowHeight=Math.max(rowHeight,height);
   members.forEach(({ref,guild},n) => {
    const id='guild:'+ref, alliances=diplomacyMemberships(data,ref);
    nodes.set(id,{id,label:guild.tag,detail:alliances.map(a => a.name).join(' · ')||'Independent',guild,
     x:x+12+(n%2)*165,y:top+42+Math.floor(n/2)*81,width:156,height:64});
   });
  });
  top += rowHeight+16;
 }
 return {width,height:top+14,groups,nodes};
}

export function diplomacyLine(from:DiplomacyNode,to:DiplomacyNode,parallel=false) {
 const dx=to.x+to.width/2-from.x-from.width/2,dy=to.y+to.height/2-from.y-from.height/2;
 const length=Math.hypot(dx,dy)||1;
 const offset=parallel?6:0, ox=-dy/length*offset, oy=dx/length*offset;
 const edge=(node:DiplomacyNode)=>Math.min(node.width/2/Math.abs(dx||0.01),node.height/2/Math.abs(dy||0.01));
 const start=edge(from),end=edge(to);
 return {x1:from.x+from.width/2+dx*start+ox,y1:from.y+from.height/2+dy*start+oy,
  x2:to.x+to.width/2-dx*end+ox,y2:to.y+to.height/2-dy*end+oy};
}

const xml=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const truncate=(value:string,max:number)=>value.length>max?value.slice(0,max-1)+'…':value;

/** The Discord attachment uses the dashboard's faction layout and line styles. */
export function allianceChartSvg(input:Diplomacy,guilds:DiplomacyGuild[]) {
 const data=normalizeDiplomacy(input),{width,height,groups,nodes}=layoutDiplomacy(data,guilds);
 const panels=groups.map(g=>`<rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="12" fill="#122733" stroke="#334e5e"/><text x="${g.x+12}" y="${g.y+26}" fill="#dfebf1" font-size="17">${xml(g.label)}</text>`).join('');
 const markers=Object.entries(DIPLOMACY_STYLES).map(([status,style])=>`<marker id="arrow-${status}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><polygon points="0,0 8,4 0,8" fill="${style.color}"/></marker>`).join('');
 const lines=data.relations.map(r=>{
  const from=nodes.get(r.from),to=nodes.get(r.to),style=DIPLOMACY_STYLES[r.status];
  if(!from||!to||!style)return '';
  const {x1,y1,x2,y2}=diplomacyLine(from,to,data.relations.some(other=>other.from===r.to&&other.to===r.from));
  return `<g data-treaty-from="${xml(r.from)}" data-treaty-to="${xml(r.to)}"><title>${xml(from.label)} ${r.directed?'→':'↔'} ${xml(to.label)}: ${r.status} · ${r.directed?'One-way':'Mutual'}</title><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${style.color}" stroke-width="3" stroke-dasharray="${style.dash??'none'}" ${r.directed?`marker-end="url(#arrow-${r.status})"`:''}/></g>`;
 }).join('');
 const cards=[...nodes.values()].map(n=>{
  const member=n.guild?` data-member="${xml(n.id.slice(6))}"`:'';
  const inset=n.x+10, border= /^#[a-f0-9]{6}$/i.test(n.color??'')?n.color:'#557485';
  const caption=n.guild?n.guild.name??n.label:n.detail??'';
  const allianceLines=n.guild?(n.detail??'').split(' · '):[];
  const membership=allianceLines.length>1?`${allianceLines.length} alliances`:allianceLines[0]??'';
  return `<g${member}><title>${xml(n.label)} · ${xml(n.detail)}</title><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="#0c1824" stroke="${border}"/><text x="${inset}" y="${n.y+19}" fill="#f4f8fb" font-size="14" font-weight="700">${xml(truncate(n.label,n.guild?18:27))}</text><text x="${inset}" y="${n.y+35}" fill="#b9cbd6" font-size="11">${xml(truncate(caption,n.guild?22:32))}</text>${membership?`<text x="${inset}" y="${n.y+51}" fill="#b9cbd6" font-size="11">${xml(truncate(membership,22))}</text>`:''}</g>`;
 }).join('');
 const legend=Object.values(DIPLOMACY_STYLES).filter(s=>s!==DIPLOMACY_STYLES.NAP||data.relations.some(r=>r.status==='NAP')).map((style,i)=>{
  const x=30+i*210;
  return `<line x1="${x}" y1="65" x2="${x+30}" y2="65" stroke="${style.color}" stroke-width="3" stroke-dasharray="${style.dash??'none'}"/><text x="${x+38}" y="69" fill="#dce8ef" font-size="13">${style.label}</text>`;
 }).join('');
 const membershipRows=data.alliances.flatMap(a=>{
  const members=data.memberships.filter(m=>m.allianceId===a.id).map(m=>nodes.get('guild:'+m.guildTag)?.label??m.guildTag).sort();
  const rows:string[]=[];
  for(let i=0;i<members.length;i+=10)rows.push(members.slice(i,i+10).join(' · '));
  return [{name:a.name,color:a.color,members:rows.shift()??'No members'},...rows.map(row=>({name:'',color:a.color,members:row}))];
 });
 const membershipHeight=membershipRows.length?40+membershipRows.length*21:0;
 const imageHeight=height+membershipHeight;
 const membershipTable=membershipRows.length?`<text x="30" y="${height+5}" fill="#e3edf3" font-size="17" font-weight="700">Alliance membership</text>`+membershipRows.map((row,i)=>{
  const y=height+30+i*21;
  return `<text x="30" y="${y}" fill="#e3edf3" font-size="13">${xml(truncate(row.name,45))}</text><text x="405" y="${y}" fill="#b9cbd6" font-size="13">${xml(row.members)}</text>`;
 }).join(''):'';
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${imageHeight}" viewBox="0 0 ${width} ${imageHeight}"><defs>${markers}</defs><rect width="100%" height="100%" fill="#0d1b26"/><g font-family="DejaVu Sans, sans-serif"><text x="30" y="38" fill="#f4d49b" font-size="25" font-weight="700">WoSB Guilds &amp; Alliances</text>${legend}${nodes.size?panels:'<text x="30" y="125" fill="#e3f4ff" font-size="20">No guilds or alliances tracked. Add them in the dashboard.</text>'}<g data-external-treaties="true">${lines}</g>${cards}${membershipTable}</g></svg>`;
}
