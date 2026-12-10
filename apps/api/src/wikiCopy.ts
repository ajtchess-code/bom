// The synced BOM wiki copy as data: pages for the dashboard's own wiki view, search, and answers for BOM Banter / /wiki ask.
// Reads the active copy installed by scripts/wiki-sync.mjs (data/compendium-active.json) and re-reads it after each sync.
import {readFile,readdir,stat} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {buildSearchIndex,isWikiContentPath,normalizeQuery,parseWikiPage,pickFields,queryTerms,searchWiki,wikiHref,type WikiPage,type WikiSearchIndex} from '@bom/shared';

type Copy={release:string;directory:string;pages:WikiPage[];byPath:Map<string,WikiPage>;index:WikiSearchIndex;generated:string|null;loadedAt:number};
let copy:Copy|null=null,loading:Promise<Copy|null>|null=null,checkedAt=0;
const activeFile=()=>join(process.cwd(),'data','compendium-active.json');

async function walk(root:string,dir=root,out:string[]=[]){
  for(const e of await readdir(dir,{withFileTypes:true})){
    const p=join(dir,e.name);
    if(e.isDirectory()){if(!['assets','admin','data','.git','node_modules'].includes(e.name))await walk(root,p,out);}
    else{const rel=relative(root,p).split('\\').join('/');if(isWikiContentPath(rel))out.push(rel);}
  }
  return out;
}
async function load():Promise<Copy|null>{
  let active:any;try{active=JSON.parse(await readFile(activeFile(),'utf8'));}catch{return null;}
  if(!active?.directory)return null;
  if(copy?.release===active.release)return copy;
  const dir=String(active.directory);
  const meta:any[]=JSON.parse(await readFile(join(dir,'search.json'),'utf8').catch(()=> '[]'));
  const byUrl=new Map<string,any>(meta.filter(m=>m&&typeof m.u==='string').map(m=>[m.u,m]));
  const pages:WikiPage[]=[];
  for(const path of await walk(dir)){
    try{const m=byUrl.get(path),p=parseWikiPage(path,await readFile(join(dir,path),'utf8'),m?.c??'');if(p){p.keywords=String(m?.k??'');pages.push(p);}}catch(e:any){console.warn('[wiki-copy] could not read',path,e?.message);}
  }
  // Entries that live on a section of a page (upgrades, cosmetics, …) are searchable on their own.
  const anchors=meta.filter(m=>typeof m.u==='string'&&m.u.includes('#')).map(m=>({path:m.u,title:String(m.t??''),section:String(m.c??''),category:String(m.c??''),keywords:String(m.k??''),summary:String(m.k??'').slice(0,300),text:String(m.k??''),infobox:[] as [string,string][]}));
  let generated:string|null=null;try{generated=JSON.parse(await readFile(join(dir,'site.json'),'utf8')).generated_utc??null;}catch{}
  copy={release:active.release,directory:dir,pages,byPath:new Map(pages.map(p=>[p.path,p])),index:buildSearchIndex([...pages,...anchors]),generated,loadedAt:Date.now()};
  console.log(`[wiki-copy] loaded ${pages.length} pages and ${anchors.length} entries from ${active.release}`);
  return copy;
}
/** The current copy; checks for a newer sync at most every 30 seconds. */
export async function wikiCopy(){
  if(copy&&Date.now()-checkedAt<30_000)return copy;
  checkedAt=Date.now();
  if(!loading)loading=load().finally(()=>{loading=null;});
  return loading;
}

const num=(v:string)=>{const m=String(v).replace(/,/g,'').match(/-?\d+(\.\d+)?/);return m?Number(m[0]):NaN;};
const link=(path:string)=>wikiHref(path.split('#')[0],path.includes('#')?'#'+path.split('#')[1]:'');
const source=(p:{path:string;title:string})=>({id:`wiki:${p.path}`,name:p.title,ref:p.path,href:link(p.path)});
const firstSentence=(s:string)=>(s.match(/^.{20,260}?[.!?](\s|$)/)?.[0]??s.slice(0,240)).trim();
const SUPER:[RegExp,RegExp,'max'|'min'][]=[
  [/\b(fastest|quickest)\b/,/^speed/i,'max'],[/\bslowest\b/,/^speed/i,'min'],
  [/\b(tankiest|toughest|beefiest|most (hp|health|hull))\b/,/hull hp/i,'max'],[/\b(least|lowest) (hp|health|hull)\b/,/hull hp/i,'min'],
  [/\b(most|highest|best) armou?r\b/,/^armou?r/i,'max'],[/\b(least|lowest|worst) armou?r\b/,/^armou?r/i,'min'],
  [/\b(most|best|highest) (turn|turning|mobility|agile|maneuverab\w*)\b|\bmost agile\b/,/mobility/i,'max'],
  [/\b(most|biggest|largest|highest) (cargo|hold|capacity)\b/,/cargo/i,'max'],[/\b(most|biggest|largest) crew\b/,/^crew/i,'max'],
];
export type CopyAnswer={answer:string;intent:string;confidence:'confirmed'|'unknown';sources:any[];data:any;suggestions:string[]};

/** Answer a question from the wiki copy, or null when it isn't a wiki question this can answer well. */
export type PortStatus={owner:string|null;windowHour:number|null;protectionUntil:string|null;protectionUsed:boolean;liberations:{tag:string;expiresAt:string}[];updatedAt:string|null}|null;
export async function answerFromWikiCopy(question:string,opts:{lastPath?:string|null;ai?:(context:string,question:string)=>Promise<string|null>;portStatus?:(portName:string)=>Promise<PortStatus>}={}):Promise<CopyAnswer|null>{
  const c=await wikiCopy();if(!c)return null;
  const q=normalizeQuery(question);if(!q)return null;
  const rank=Number(q.match(/\b(?:rank|rate|tier|br)\s*(\d)\b/)?.[1]??q.match(/\b(\d)(?:st|nd|rd|th)? (?:rate|rank)\b/)?.[1]??NaN);

  // "fastest rank 3 ship", "tankiest ship": compare every ship that has that stat.
  for(const [ask,field,dir] of SUPER){if(!ask.test(q))continue;
    const rows=c.pages.filter(p=>p.section==='Ships'&&(!Number.isFinite(rank)||num(p.infobox.find(r=>/^rank$/i.test(r[0]))?.[1]??'')===rank)).map(p=>({p,row:p.infobox.find(r=>field.test(r[0]))})).filter(x=>x.row&&Number.isFinite(num(x.row[1])));
    if(rows.length<2)break;
    rows.sort((a,b)=>dir==='max'?num(b.row![1])-num(a.row![1]):num(a.row![1])-num(b.row![1]));
    const top=rows.slice(0,5),label=top[0].row![0];
    return {answer:`${dir==='max'?'Highest':'Lowest'} ${label}${Number.isFinite(rank)?` among rank ${rank} ships`:' among ships'}: ${top.map((x,i)=>`${i+1}. ${x.p.title} (${x.row![1]})`).join(' · ')}.`,intent:'wiki.superlative',confidence:'confirmed',sources:top.slice(0,3).map(x=>source(x.p)),data:{field:label,results:top.map(x=>({name:x.p.title,value:x.row![1],path:x.p.path})),entityKey:null},suggestions:top.slice(0,3).map(x=>`Tell me about ${x.p.title}`)};
  }

  // "X vs Y" / "compare X and Y": the stats both have, side by side.
  const parts=/\b(vs|versus|compare|compared|or)\b/.test(q)?question.replace(/\b(compare|compared|with|to)\b/gi,' ').split(/\b(?:vs\.?|versus|and|or)\b|,/i).map(s=>s.trim()).filter(Boolean):[];
  if(parts.length>=2&&/\b(vs|versus|compare|compared)\b/.test(q)){
    const found=parts.map(p=>searchWiki(c.index,p,1)[0]).filter(h=>h&&h.score>=55).map(h=>c.byPath.get(h.path)).filter(Boolean) as WikiPage[];
    const uniq=[...new Map(found.map(p=>[p.path,p])).values()];
    if(uniq.length>=2){const keys=uniq[0].infobox.map(r=>r[0]).filter(k=>uniq.every(p=>p.infobox.some(r=>r[0]===k)));
      if(keys.length)return {answer:`${uniq.map(p=>p.title).join(' vs ')}: ${keys.slice(0,9).map(k=>`${k} ${uniq.map(p=>p.infobox.find(r=>r[0]===k)![1]).join(' / ')}`).join(' · ')}.`,intent:'wiki.compare',confidence:'confirmed',sources:uniq.map(source),data:{comparison:{entities:uniq.map(p=>({name:p.title,path:p.path})),fields:keys}},suggestions:uniq.map(p=>`Tell me about ${p.title}`)};}
  }

  const hits=searchWiki(c.index,question,6);
  const top=hits[0],second=hits[1];
  const fieldsOnly=queryTerms(question).length<=2&&pickFields(question,[['Hull HP',''],['Armor',''],['Speed',''],['Crew',''],['Cargo',''],['Mobility',''],['Rank','']]).length>0;
  // A follow-up such as "what about its armor?" uses the page from the last answer.
  let page=(top&&top.score>=55?c.byPath.get(top.path.split('#')[0]):null)??(fieldsOnly&&opts.lastPath?c.byPath.get(opts.lastPath):null);

  // A class or type with no page of its own ("galleon", "mortar galley"): list the ships of that kind.
  if(!page||(top&&top.score<70)){
    const terms=queryTerms(question).filter(t=>t.length>3&&!['ship','list','show','which'].includes(t));
    // Class and type together, so "mortar galley" matches Class Mortar + Type Galley.
    const kindWords=(p:WikiPage)=>new Set(normalizeQuery(p.infobox.filter(([k])=>/^(class|type|faction)$/i.test(k)).map(([,v])=>v).join(' ')).split(' ').map(w=>w.replace(/s$/,'')));
    if(terms.length){const kinds=c.pages.filter(p=>{const w=kindWords(p);return w.size>0&&terms.every(t=>w.has(t)||w.has(t.replace(/s$/,'')));});
      if(kinds.length>=2&&(!top||top.score<70)){const label=terms.map(t=>t[0].toUpperCase()+t.slice(1)).join(' ');
        return {answer:`${label} (${kinds.length}): ${kinds.slice(0,20).map(p=>p.title).join(', ')}${kinds.length>20?'…':''}.`,intent:'wiki.list',confidence:'confirmed',sources:kinds.slice(0,3).map(source),data:{results:kinds.map(p=>({name:p.title,path:p.path}))},suggestions:kinds.slice(0,3).map(p=>`Tell me about ${p.title}`)};
      }
      if(kinds.length===1&&!page)page=kinds[0];}
  }

  const portWords=/\b(own|owns|owner|owned|held|holds|hold|who has|protect\w*|shield\w*|timer|window|liberat\w*)\b/;
  if(!page&&portWords.test(q)){const ph=hits.find(h=>h.section==='Ports'&&h.score>=30);if(ph)page=c.byPath.get(ph.path)??null;}
  // Live port questions ("who owns nevis", "is aruba protected", "when is the nevis timer") come from Port Timers.
  if(page&&page.section==='Ports'&&opts.portStatus&&(portWords.test(q)||/\bwhen\b/.test(q))){
    const name=page.title.replace(/^Port\s+/i,''),st=await opts.portStatus(name).catch(()=>null);
    const left=(iso:string)=>{const m=Math.max(0,Math.round((new Date(iso).getTime()-Date.now())/60000));const d=Math.floor(m/1440),h=Math.floor(m%1440/60);return d?`${d}d ${h}h`:h?`${h}h ${m%60}m`:`${m%60}m`;};
    if(st){const bits=[st.owner?`${name} is held by ${st.owner}.`:`Port Timers has no owner recorded for ${name}.`];
      if(st.windowHour!=null)bits.push(`Battle hour ${String(st.windowHour).padStart(2,'0')}:00 game time.`);
      if(st.protectionUntil&&new Date(st.protectionUntil).getTime()>Date.now())bits.push(`Protected for another ${left(st.protectionUntil)}.`);else bits.push(st.protectionUsed?'Its protection has been used.':'Protection is available.');
      const libs=st.liberations.filter(l=>new Date(l.expiresAt).getTime()>Date.now());if(libs.length)bits.push(`Liberated: ${libs.map(l=>`${l.tag} (${left(l.expiresAt)} left)`).join(', ')}.`);
      return {answer:bits.join(' '),intent:'port.status',confidence:'confirmed',sources:[{id:'port-timers',name:'Port Timers',ref:'port-timers',href:'/dashboard/port-battles/timers'},source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:[`Tell me about ${page.title}`]};}
  }
  if(page){
    // Two names that fit about equally well: ask instead of guessing.
    if(top&&second&&top.score-second.score<6&&top.score<100&&!page.infobox.length)
      return {answer:`Did you mean ${top.title} or ${second.title}?`,intent:'wiki.clarify',confidence:'unknown',sources:[],data:{options:[top,second]},suggestions:[`Tell me about ${top.title}`,`Tell me about ${second.title}`]};
    const anchor=top&&top.path.includes('#')&&top.path.startsWith(page.path)?top:null;
    if(anchor){const entry:any=c.index.items.find(i=>i.page.path===anchor.path)?.page;return {answer:`${anchor.title}${entry?.category?` (${entry.category})`:''}: ${entry?.keywords||entry?.summary||'see the wiki entry'}.`,intent:'wiki.entry',confidence:'confirmed',sources:[source({path:anchor.path,title:anchor.title})],data:{path:anchor.path,entityKey:null},suggestions:[]};}
    const asked=pickFields(question,page.infobox);
    if(asked.length)return {answer:`${page.title}: ${asked.map(([k,v])=>`${k} ${v}`).join(' · ')}.`,intent:'wiki.fact',confidence:'confirmed',sources:[source(page)],data:{path:page.path,fields:asked,subject:page.title,entityKey:null},suggestions:[`Tell me about ${page.title}`]};
    // A section of the page that matches the question ("where to hit anson", "nevis defences").
    const terms=queryTerms(question),titleWords=new Set(normalizeQuery(page.title).split(' '));
    const want=terms.filter(t=>!titleWords.has(t)&&t.length>=3);
    const table=want.length?page.tables.find(t=>want.some(w=>normalizeQuery(`${t.section} ${t.caption}`).includes(w))):null;
    // Otherwise a heading that matches ("where to hit it", "building this ship"): its opening lines.
    const heading=!table&&want.length?page.headings.find(h=>want.some(w=>normalizeQuery(h.text).split(' ').some(x=>x===w||x.replace(/s$/,'')===w))):null;
    if(heading){const at=page.text.indexOf(heading.text),next=page.headings[page.headings.indexOf(heading)+1],end=next?page.text.indexOf(next.text,at+heading.text.length):-1;
      const body=page.text.slice(at+heading.text.length,end>at?end:at+700).trim().split('\n').slice(0,3).join(' ').slice(0,420);
      if(at>=0&&body)return {answer:`${page.title} — ${heading.text}: ${body}`,intent:'wiki.section',confidence:'confirmed',sources:[source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:[`Tell me about ${page.title}`]};}
    if(table&&table.rows.length){const rows=table.rows.slice(0,6).map(r=>r.filter(Boolean).join(': ')).join(' · ');
      return {answer:`${page.title} — ${table.section||table.caption}: ${rows}${table.rows.length>6?' …':''}`,intent:'wiki.section',confidence:'confirmed',sources:[source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:[`Tell me about ${page.title}`]};}
    // Free-form questions about a guide or article: let the AI answer from this page only, when it's set up.
    const freeForm=!page.infobox.length&&(want.length>=1||/^(how|why|what|when|can|do|does|is|are|should)\b/.test(q));
    if(freeForm&&opts.ai){const context=`${page.title}\n${page.text.slice(0,7000)}`;const text=await opts.ai(context,question).catch(()=>null);
      if(text)return {answer:text,intent:'wiki.guide',confidence:'confirmed',sources:[source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:[`Open ${page.title}`]};}
    // A guide or article without the AI: say what it covers and link it.
    if(!page.infobox.length&&page.headings.length>=2)return {answer:`${page.title}${page.summary?` — ${firstSentence(page.summary)}`:''} It covers ${page.headings.slice(0,6).map(h=>h.text).join(', ')}${page.headings.length>6?' and more':''}.`,intent:'wiki.page',confidence:'confirmed',sources:[source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:page.headings.slice(0,3).map(h=>`${page.title}: ${h.text}`)};
    const stats=page.infobox.filter(([k])=>!/^(tier|required rank|extra upgrade slots|unit slots)$/i.test(k)).slice(0,7).map(([k,v])=>`${k} ${v}`).join(' · ');
    const lead=page.summary?firstSentence(page.summary):'';
    return {answer:`${page.title}${stats?` — ${stats}.`:'.'}${lead?` ${lead}`:''}`,intent:'wiki.page',confidence:'confirmed',sources:[source(page)],data:{path:page.path,subject:page.title,entityKey:null},suggestions:page.headings.slice(0,3).map(h=>`${page.title} ${h.text.toLowerCase()}`)};
  }
  return null;
}

export function registerWikiCopyRoutes(app:any,{requireMember}:{requireMember:any}){
  app.get('/v1/wiki/copy/page',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;const c=await wikiCopy();if(!c)return reply.code(404).send({error:'wiki_not_installed'});
    const path=String(req.query?.path??'index.html').split('#')[0].replace(/^\/+/,'');const p=c.byPath.get(path);if(!p)return reply.code(404).send({error:'page_not_found'});
    const {text,tables,...rest}=p;return {...rest,release:c.release,generated:c.generated};});
  app.get('/v1/wiki/copy/search',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;const c=await wikiCopy();if(!c)return {hits:[]};
    return {hits:searchWiki(c.index,String(req.query?.q??'').slice(0,200),Math.min(30,Number(req.query?.limit)||12)).map(h=>({...h,href:link(h.path)}))};});
  app.get('/v1/wiki/copy/home',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;const c=await wikiCopy();if(!c)return reply.code(404).send({error:'wiki_not_installed'});
    const sections=new Map<string,{title:string;path:string}[]>();for(const p of c.pages)if(!['General','Categories'].includes(p.section))sections.set(p.section,[...(sections.get(p.section)??[]),{title:p.title,path:p.path}]);
    return {release:c.release,generated:c.generated,sections:[...sections].map(([name,pages])=>({name,count:pages.length,pages:pages.sort((a,b)=>a.title.localeCompare(b.title))})),categories:c.pages.filter(p=>p.section==='Categories').map(p=>({title:p.title.replace(/^Category:\s*/,''),path:p.path}))};});
}
export const _internals={load};
