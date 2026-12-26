import {battleArtworkKey,battleArtworkRecords} from '@bom/shared/battle-artwork';
import sharp,{type OverlayOptions} from 'sharp';
import {readFile,mkdir,access,writeFile,rename,readdir,stat,unlink,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const safe=(s:any)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const tagKey=(s:any)=>String(s??'').trim().toUpperCase();
export const artworkFaction=(s:any)=>{const name=String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'');return /antilia|brit/i.test(name)?'antilia':/espan|span|hispaniola/i.test(name)?'espaniol':/kai|severia/i.test(name)?'kai-severia':'pirates';};
const isBOM=(s:any)=>['BOM','ßǾM'].includes(tagKey(s));
const palettes:Record<string,string[]>={bom:['#fff5bd','#efbc4f','#9b5c16'],antilia:['#ffd3d8','#e63c57','#8c102a'],espaniol:['#ffe4a5','#f28637','#a92117'],'kai-severia':['#d4f5ff','#4cb6f0','#2051ab'],pirates:['#ffffff','#bcc7d4','#677383']};
const pending=new Map<string,Promise<string|null>>();
/** Where each template's painted crest is centred, at the 2048px working width. */
const CROP=924,BOM_CREST_X=557,CREST_X:Record<string,number>={antilia:1467,'kai-severia':1465,espaniol:1480,pirates:1475};
/** A guild's full name for the banner, unless the catalogue hasn't confirmed it yet. */
const bannerName=(r:any)=>{if(isBOM(r.tag))return 'BAND OF MISFITS';const n=String(r.name??'').trim();return n&&!/awaiting verification/i.test(n)&&n.toUpperCase()!==tagKey(r.tag)?n.toUpperCase():'';};
// Each new matchup renders a ~4 MB PNG. Reused images get their mtime refreshed; images unused
// for PB_ART_RETENTION_DAYS (default 45) are removed so the host disk cannot fill up over time.
const artRetentionMs=Math.max(7,Number(process.env.PB_ART_RETENTION_DAYS)||45)*86_400_000;
let lastArtPrune=0;
async function pruneArtworkCache(dir:string){
 if(Date.now()-lastArtPrune<3_600_000)return;lastArtPrune=Date.now();
 try{for(const name of await readdir(dir)){if(!/^[a-f0-9]{64}\.png$|\.tmp$/.test(name))continue;const file=join(dir,name);const info=await stat(file).catch(()=>null);if(info&&Date.now()-info.mtimeMs>(name.endsWith('.tmp')?3_600_000:artRetentionMs))await unlink(file).catch(()=>{});}}
 catch(error:any){if(error?.code!=='ENOENT')console.warn('[pb-artwork] cache prune failed:',String(error?.message??error));}
}
const captions:Record<string,string[]>={
 ko:['%s 항구전','공격 측','방어 측'],
 ru:['БОЙ ЗА ПОРТ %s','АТАКУЮЩИЕ','ЗАЩИТНИКИ'],
 es:['BATALLA POR %s','ATACANTES','DEFENSORES'],
 fr:['BATAILLE DE %s','ATTAQUANTS','DÉFENSEURS'],
 de:['SCHLACHT UM %s','ANGREIFER','VERTEIDIGER'],
 zh:['%s港口战','进攻方','防守方'],
 en:['BATTLE OF %s','ATTACKERS','DEFENDERS']
};
export async function ensureBattleArtwork(b:any,guilds:any[],base:string,lang='en'):Promise<string|null>{
 if(!/^https?:\/\//.test(base))return null;
 const defaults=await readFile(join(process.cwd(),'data/pb/guild-defaults.json'),'utf8').then(JSON.parse).catch(()=>undefined);
 const copy=captions[lang]??captions.en;
 let port=String(b.port_name??'Unknown Port');
 if(copy!==captions.en){
  const {names}=await import(new URL('../../../tools/misfit/local/glossary.mjs',import.meta.url).href);
  port=names(port,'en',lang).find((n:any)=>n.raw===port)?.name||port;
 }
 // French joins the word to a name that starts with a vowel.
 const joined=lang==='fr'&&/^[aeiouyhàâéèêëîïôùû]/i.test(port);
 const title=(joined?'BATAILLE D’%s':copy[0]).replace('%s',()=>port.toUpperCase());
 const records=battleArtworkRecords(b,guilds,defaults);
 // Keep the canonical English key used by the dashboard and schedule webhooks.
 const key=battleArtworkKey(b,copy===captions.en?records:[...records,lang,title,copy]);const url=`${base.replace(/\/$/,'')}/pb-art/${key}.png`;
 if(pending.has(key))return pending.get(key)!;
 const task=(async()=>{
 const cacheDir=join(process.cwd(),'data/pb-art'),out=join(cacheDir,key+'.png');void pruneArtworkCache(cacheDir);try{await access(out);const now=new Date();await utimes(out,now,now).catch(()=>{});return url;}catch{}
 const assets=join(process.cwd(),'apps/controller/assets/pb-matchups'),w=2048,h=800,half=w/2,parts:OverlayOptions[]=[];
 // Templates contain artwork only. Port names, roles and tags are always rendered here.
 // Each template has one crest painted on its right (BOM's is on the left of the antilia template). Every side is
 // positioned so its crest sits exactly in the middle of its half; all text is then centred on the same line.
 const halves=await Promise.all(records.map(async r=>{const bom=isBOM(r.tag),faction=bom?'antilia':artworkFaction(r.faction);const full=await sharp(join(assets,`cinematic-${faction}.png`)).resize(w,h,{fit:'fill'}).png().toBuffer();const crest=bom?BOM_CREST_X:CREST_X[faction]??1470;
  // Crop beside the template's own painted VS emblem (never through it), then slide the art so the crest is centred,
  // mirroring the few pixels that slide in at the edge.
  const left=bom?0:w-CROP-6,cropped=await sharp(full).extract({left,top:0,width:CROP,height:h}).resize(half,h,{fit:'fill'}).png().toBuffer();
  const shift=Math.round(half/2-(crest-left)*half/CROP),pad=Math.abs(shift)+2;
  return sharp(await sharp(cropped).extend({left:pad,right:pad,extendWith:'mirror'}).png().toBuffer()).extract({left:pad-shift,top:0,width:half,height:h}).png().toBuffer();}));
 parts.push({input:halves[0],left:0,top:0},{input:halves[1],left:half,top:0});
 // The templates have their own divider lines painted in, which never line up with our text. Darken the lower
 // area so they fade out, give both halves the same top band, and draw our own rules below.
 parts.push({input:Buffer.from(`<svg width="${w}" height="${h}"><defs><linearGradient id="top" x2="0" y2="1"><stop stop-color="#05080d" stop-opacity=".94"/><stop offset=".6" stop-color="#05080d" stop-opacity=".8"/><stop offset="1" stop-color="#05080d" stop-opacity="0"/></linearGradient><linearGradient id="low" x2="0" y2="1"><stop offset="0" stop-color="#05080d" stop-opacity="0"/><stop offset=".3" stop-color="#05080d" stop-opacity=".78"/><stop offset="1" stop-color="#05080d" stop-opacity=".95"/></linearGradient></defs><rect width="${w}" height="240" fill="url(#top)"/><rect y="470" width="${w}" height="${h-470}" fill="url(#low)"/></svg>`)});
 parts.push({input:Buffer.from('<svg width="2048" height="800"><defs><linearGradient id="seam"><stop offset="0" stop-color="#05080d" stop-opacity="0"/><stop offset=".5" stop-color="#05080d" stop-opacity=".85"/><stop offset="1" stop-color="#05080d" stop-opacity="0"/></linearGradient><linearGradient id="edgeL"><stop stop-color="#05080d" stop-opacity=".95"/><stop offset=".55" stop-color="#05080d" stop-opacity=".6"/><stop offset="1" stop-color="#05080d" stop-opacity="0"/></linearGradient><linearGradient id="edgeR"><stop stop-color="#05080d" stop-opacity="0"/><stop offset=".45" stop-color="#05080d" stop-opacity=".6"/><stop offset="1" stop-color="#05080d" stop-opacity=".95"/></linearGradient></defs><rect x="904" y="140" width="240" height="660" fill="url(#seam)"/><rect width="230" height="800" fill="url(#edgeL)"/><rect x="1818" width="230" height="800" fill="url(#edgeR)"/><path d="M1024 140V800" stroke="#d3ac60" stroke-width="3"/><circle cx="1024" cy="420" r="96" fill="#0b1520" stroke="#e1be76" stroke-width="5"/><circle cx="1024" cy="420" r="86" fill="none" stroke="#826633" stroke-width="1.5"/></svg>')});
 async function label(value:any,cx:number,y:number,width:number,height:number,palette=palettes.bom,maxWidth=width,beneath?:(ink:{width:number,height:number})=>void){
 const text=String(value??'').trim().slice(0,160)||'?';
 const raw=await sharp({text:{text:`<span foreground="white">${safe(text)}</span>`,font:/[\u3000-\u9fff\uac00-\ud7af]/.test(text)?'Droid Sans Fallback':'DejaVu Serif Bold',fontfile:join(assets,/[\u3000-\u9fff\uac00-\ud7af]/.test(text)?'cjk.ttf':'title.ttf'),width,height,align:'centre',rgba:true}}).png().toBuffer({resolveWithObject:true});
 // Pango text canvases include asymmetric transparent padding. Trim to the
 // actual painted glyph bounds before centering each heading or guild tag.
 let ink=await sharp(raw.data).trim({background:'#00000000',threshold:1}).png().toBuffer({resolveWithObject:true});
 // Long port names shrink to fit their plaque instead of running past it.
 if(ink.info.width>maxWidth)ink=await sharp(ink.data).resize({width:Math.floor(maxWidth)}).png().toBuffer({resolveWithObject:true});
 const tw=ink.info.width,th=ink.info.height;
 const gradient=Buffer.from(`<svg width="${tw}" height="${th}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${palette[0]}"/><stop offset=".48" stop-color="${palette[1]}"/><stop offset="1" stop-color="${palette[2]}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`);
 const colored=await sharp(gradient).composite([{input:ink.data,blend:'dest-in'}]).png().toBuffer();
 const shadow=await sharp({create:{width:tw,height:th,channels:4,background:'#000000'}}).composite([{input:ink.data,blend:'dest-in'}]).png().toBuffer();const left=Math.round(cx-(tw+2)/2),top=Math.round(y-(th+3)/2);
 beneath?.({width:tw,height:th});
 parts.push({input:shadow,left:left+2,top:top+3},{input:colored,left,top});
 return {width:tw,height:th};
 }
 /** A gold rule centred on cx, broken around a label of the given width. */
 const rule=(cx:number,y:number,reach:number,gap:number)=>{const a=cx-reach,b=cx-gap/2,c=cx+gap/2,d=cx+reach,diamond=(x:number)=>`<path d="M${x} ${y-7}L${x+7} ${y}L${x} ${y+7}L${x-7} ${y}Z" fill="#e1be76"/>`;parts.push({input:Buffer.from(`<svg width="${w}" height="${h}">${gap>0?`<path d="M${a} ${y}H${b}M${c} ${y}H${d}" stroke="#d3ac60" stroke-width="3"/>${diamond(b-10)}${diamond(c+10)}`:`<path d="M${a} ${y}H${d}" stroke="#d3ac60" stroke-width="3"/>${diamond(cx)}`}${diamond(a)}${diamond(d)}</svg>`)});};
 // The title sits on a smoked-glass plaque sized to it, so the art behind still shows through.
 await label(title,1024,82,1080,64,palettes.bom,860,({width:tw})=>{
  const pw=Math.max(620,tw+170),x=1024-pw/2,y=26,ph=112,c=16,r=x+pw,bt=y+ph,m=y+ph/2;
  const shape=(i:number)=>`M${x+c+i} ${y+i}H${r-c-i}L${r-i} ${y+c+i}V${bt-c-i}L${r-c-i} ${bt-i}H${x+c+i}L${x+i} ${bt-c-i}V${y+c+i}Z`;
  const diamond=(cx:number)=>`<path d="M${cx} ${m-9}L${cx+9} ${m}L${cx} ${m+9}L${cx-9} ${m}Z" fill="#e1be76"/>`;
  parts.push({input:Buffer.from(`<svg width="${w}" height="${h}"><defs><linearGradient id="arm"><stop stop-color="#d3ac60" stop-opacity="0"/><stop offset="1" stop-color="#d3ac60"/></linearGradient><linearGradient id="arm2"><stop stop-color="#d3ac60"/><stop offset="1" stop-color="#d3ac60" stop-opacity="0"/></linearGradient></defs><path d="${shape(0)}" fill="#070b12" fill-opacity=".66"/><path d="${shape(0)}" fill="none" stroke="#d3ac60" stroke-width="3"/><path d="${shape(8)}" fill="none" stroke="#826633" stroke-width="1.5"/><rect x="${x-190}" y="${m-1.5}" width="170" height="3" fill="url(#arm)"/><rect x="${r+20}" y="${m-1.5}" width="170" height="3" fill="url(#arm2)"/>${diamond(x-12)}${diamond(r+12)}</svg>`)});
 });
 const cream=['#fff9e7','#eee2c2','#cab484'];
 // Each side: role on a broken rule, the guild tag, BOM's full name, and a closing rule, all centred on the crest.
 for(let i=0;i<2;i++){
  const r=records[i],cx=i*half+half/2,reach=300,name=bannerName(r);
  const role=await label(copy[i+1],cx,548,560,24,cream);rule(cx,548,reach,role.width+56);
  await label(r.tag,cx,636,570,104,palettes[isBOM(r.tag)?'bom':artworkFaction(r.faction)],reach*2);
  if(name)await label(name,cx,716,700,28,cream,reach*2);
  rule(cx,name?762:740,reach,0);
 }
 await label('VS',1024,420,110,64);
 const data=await sharp({create:{width:w,height:h,channels:4,background:'#080c13'}}).composite(parts).png().toBuffer();await mkdir(join(process.cwd(),'data/pb-art'),{recursive:true});const tmp=out+'.'+randomUUID()+'.tmp';await writeFile(tmp,data);await rename(tmp,out);return url;
 })().catch(error=>{console.warn('[pb-artwork] Unable to build battle image:',String(error?.message??error));return null;}).finally(()=>pending.delete(key));pending.set(key,task);return task;
}
