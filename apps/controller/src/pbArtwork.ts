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
// Each new matchup renders a ~4 MB PNG. Reused images get their mtime refreshed; images unused
// for PB_ART_RETENTION_DAYS (default 45) are removed so the host disk cannot fill up over time.
const artRetentionMs=Math.max(7,Number(process.env.PB_ART_RETENTION_DAYS)||45)*86_400_000;
let lastArtPrune=0;
async function pruneArtworkCache(dir:string){
 if(Date.now()-lastArtPrune<3_600_000)return;lastArtPrune=Date.now();
 try{for(const name of await readdir(dir)){if(!/^[a-f0-9]{64}\.png$|\.tmp$/.test(name))continue;const file=join(dir,name);const info=await stat(file).catch(()=>null);if(info&&Date.now()-info.mtimeMs>(name.endsWith('.tmp')?3_600_000:artRetentionMs))await unlink(file).catch(()=>{});}}
 catch(error:any){if(error?.code!=='ENOENT')console.warn('[pb-artwork] cache prune failed:',String(error?.message??error));}
}
export async function ensureBattleArtwork(b:any,guilds:any[],base:string):Promise<string|null>{
 if(!/^https?:\/\//.test(base))return null;
 const defaults=await readFile(join(process.cwd(),'data/pb/guild-defaults.json'),'utf8').then(JSON.parse).catch(()=>undefined);
 const records=battleArtworkRecords(b,guilds,defaults),key=battleArtworkKey(b,records);const url=`${base.replace(/\/$/,'')}/pb-art/${key}.png`;
 if(pending.has(key))return pending.get(key)!;
 const task=(async()=>{
 const cacheDir=join(process.cwd(),'data/pb-art'),out=join(cacheDir,key+'.png');void pruneArtworkCache(cacheDir);try{await access(out);const now=new Date();await utimes(out,now,now).catch(()=>{});return url;}catch{}
 const assets=join(process.cwd(),'apps/controller/assets/pb-matchups'),w=2048,h=800,half=w/2,parts:OverlayOptions[]=[];
 // Templates contain artwork only. Port names, roles and tags are always rendered here.
 const halves=await Promise.all(records.map(async r=>{const bom=isBOM(r.tag);const full=await sharp(join(assets,`cinematic-${bom?'antilia':artworkFaction(r.faction)}.png`)).resize(w,h,{fit:'fill'}).png().toBuffer();return sharp(full).extract({left:bom?0:1124,top:0,width:924,height:h}).resize(half,h,{fit:'fill'}).png().toBuffer();}));
 parts.push({input:halves[0],left:0,top:0},{input:halves[1],left:half,top:0});
 // The templates have their own divider lines painted in, which never line up with our text. Darken the lower
 // area so they fade out, give both halves the same top band, and draw our own rules below.
 parts.push({input:Buffer.from(`<svg width="${w}" height="${h}"><defs><linearGradient id="top" x2="0" y2="1"><stop stop-color="#05080d" stop-opacity=".92"/><stop offset="1" stop-color="#05080d" stop-opacity=".72"/></linearGradient><linearGradient id="low" x2="0" y2="1"><stop offset="0" stop-color="#05080d" stop-opacity="0"/><stop offset=".3" stop-color="#05080d" stop-opacity=".78"/><stop offset="1" stop-color="#05080d" stop-opacity=".95"/></linearGradient></defs><rect width="${w}" height="150" fill="url(#top)"/><path d="M0 149H${w}" stroke="#d3ac60" stroke-width="3"/><path d="M0 141H${w}" stroke="#826633" stroke-width="1"/><rect y="470" width="${w}" height="${h-470}" fill="url(#low)"/></svg>`)});
 const fullHeader=await sharp(join(assets,'cinematic-antilia.png')).resize(w,h,{fit:'fill'}).png().toBuffer();
 const headerFade=Buffer.from('<svg width="1150" height="150"><defs><linearGradient id="f"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".05" stop-color="#fff"/><stop offset=".95" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="1150" height="150" fill="url(#f)"/></svg>');
 // Fade the plaque's outer edges so the template's art beside it doesn't show as a hard strip.
 const header=await sharp(await sharp(fullHeader).extract({left:450,top:0,width:1150,height:150}).png().toBuffer()).composite([{input:headerFade,blend:'dest-in'}]).png().toBuffer();parts.push({input:header,left:450,top:0});
 parts.push({input:Buffer.from('<svg width="2048" height="800"><path d="M1024 150V800" stroke="#d3ac60" stroke-width="3"/><circle cx="1024" cy="420" r="74" fill="#0b1520" stroke="#e1be76" stroke-width="4"/><circle cx="1024" cy="420" r="66" fill="none" stroke="#826633" stroke-width="1"/></svg>')});
 async function label(value:any,cx:number,y:number,width:number,height:number,palette=palettes.bom,maxWidth=width){
 const text=String(value??'').trim().slice(0,160)||'?';
 const raw=await sharp({text:{text:`<span foreground="white">${safe(text)}</span>`,font:/[\u3000-\u9fff]/.test(text)?'Droid Sans Fallback':'DejaVu Serif Bold',fontfile:join(assets,/[\u3000-\u9fff]/.test(text)?'cjk.ttf':'title.ttf'),width,height,align:'centre',rgba:true}}).png().toBuffer({resolveWithObject:true});
 // Pango text canvases include asymmetric transparent padding. Trim to the
 // actual painted glyph bounds before centering each heading or guild tag.
 let ink=await sharp(raw.data).trim({background:'#00000000',threshold:1}).png().toBuffer({resolveWithObject:true});
 // Long port names shrink to fit their plaque instead of running past it.
 if(ink.info.width>maxWidth)ink=await sharp(ink.data).resize({width:Math.floor(maxWidth)}).png().toBuffer({resolveWithObject:true});
 const tw=ink.info.width,th=ink.info.height;
 const gradient=Buffer.from(`<svg width="${tw}" height="${th}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${palette[0]}"/><stop offset=".48" stop-color="${palette[1]}"/><stop offset="1" stop-color="${palette[2]}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`);
 const colored=await sharp(gradient).composite([{input:ink.data,blend:'dest-in'}]).png().toBuffer();
 const shadow=await sharp({create:{width:tw,height:th,channels:4,background:'#000000'}}).composite([{input:ink.data,blend:'dest-in'}]).png().toBuffer();const left=Math.round(cx-(tw+2)/2),top=Math.round(y-(th+3)/2);
 parts.push({input:shadow,left:left+2,top:top+3},{input:colored,left,top});
 return {width:tw,height:th};
 }
 /** A gold rule centred on cx, broken around a label of the given width. */
 const rule=(cx:number,y:number,reach:number,gap:number)=>{const a=cx-reach,b=cx-gap/2,c=cx+gap/2,d=cx+reach,diamond=(x:number)=>`<path d="M${x} ${y-7}L${x+7} ${y}L${x} ${y+7}L${x-7} ${y}Z" fill="#e1be76"/>`;parts.push({input:Buffer.from(`<svg width="${w}" height="${h}">${gap>0?`<path d="M${a} ${y}H${b}M${c} ${y}H${d}" stroke="#d3ac60" stroke-width="3"/>${diamond(b-10)}${diamond(c+10)}`:`<path d="M${a} ${y}H${d}" stroke="#d3ac60" stroke-width="3"/>${diamond(cx)}`}${diamond(a)}${diamond(d)}</svg>`)});};
 await label('BATTLE OF '+String(b.port_name??'Unknown Port').toUpperCase(),1024,82,1080,64,palettes.bom,860);
 const cream=['#fff9e7','#eee2c2','#cab484'];
 // Each side: role on a broken rule, the guild tag, BOM's full name, and a closing rule, all centred on the crest.
 for(let i=0;i<2;i++){
  const r=records[i],cx=i*half+(isBOM(r.tag)?620:400),reach=Math.min(300,cx-i*half-40,(i+1)*half-cx-40);
  const role=await label(i===0?'ATTACKERS':'DEFENDERS',cx,548,560,24,cream);rule(cx,548,reach,role.width+56);
  await label(r.tag,cx,636,570,104,palettes[isBOM(r.tag)?'bom':artworkFaction(r.faction)],reach*2);
  if(isBOM(r.tag))await label('BAND OF MISFITS',cx,716,570,28,cream,reach*2);
  rule(cx,isBOM(r.tag)?762:740,reach,0);
 }
 await label('VS',1024,420,110,64);
 const data=await sharp({create:{width:w,height:h,channels:4,background:'#080c13'}}).composite(parts).png().toBuffer();await mkdir(join(process.cwd(),'data/pb-art'),{recursive:true});const tmp=out+'.'+randomUUID()+'.tmp';await writeFile(tmp,data);await rename(tmp,out);return url;
 })().catch(error=>{console.warn('[pb-artwork] Unable to build battle image:',String(error?.message??error));return null;}).finally(()=>pending.delete(key));pending.set(key,task);return task;
}
