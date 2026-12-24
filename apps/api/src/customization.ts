/**
 * Member requests for a role, an emoji, a sticker or a sound: what the pages need to know about the
 * server, the message that Admiralty decides on, and the record of what was approved.
 */
import sharp from 'sharp';
import {many} from '@bom/db';
import {SOUND_SLOTS} from './sound.js';

const apiBase='https://discord.com/api/v10';
const token=()=>process.env.DISCORD_BOT_TOKEN??'';
/** Where approvals are written down. */
const LOGS={role:process.env.ROLE_LOG_CHANNEL_ID||'1585729019712901160',media:process.env.MEDIA_LOG_CHANNEL_ID||'1585728901227880598'};
/** Discord has one holographic style with fixed colours, and refuses any others. */
export const HOLOGRAPHIC={primary_color:11127295,secondary_color:16759788,tertiary_color:16761760};
type Picture={bytes:Buffer;name:string};
type Fields=[string,string][];

async function rest(path:string,init:RequestInit={}){
  const headers=new Headers({Authorization:`Bot ${token()}`});if(typeof init.body==='string')headers.set('content-type','application/json');
  const r=await fetch(apiBase+path,{...init,headers,signal:AbortSignal.timeout(15_000)}),text=await r.text();let body:any=null;try{body=text?JSON.parse(text):null;}catch{body=text;}
  if(!r.ok)throw Object.assign(new Error(body?.message??`Discord request failed (${r.status})`),{status:r.status,body});
  return body;
}
const cache=new Map<string,{at:number;value:Promise<any>}>();
/** Discord's answer, remembered for a short time. A failed answer is not remembered. */
function remember<T>(key:string,ms:number,get:()=>Promise<T>):Promise<T>{
  const old=cache.get(key);if(old&&Date.now()-old.at<ms)return old.value;
  const value=get();cache.set(key,{at:Date.now(),value});value.catch(()=>cache.delete(key));
  if(cache.size>500)for(const [k,v] of cache)if(Date.now()-v.at>600_000)cache.delete(k);
  return value;
}
export const forget=(guildId:string)=>{for(const key of [...cache.keys()])if(key.startsWith(`${guildId}:`))cache.delete(key);};
const guild=(id:string)=>remember(`${id}:guild`,60_000,()=>rest(`/guilds/${id}`));
const emojisOf=(id:string)=>remember<any[]>(`${id}:emojis`,30_000,()=>rest(`/guilds/${id}/emojis`));
const stickersOf=(id:string)=>remember<any[]>(`${id}:stickers`,30_000,()=>rest(`/guilds/${id}/stickers`));
const soundsOf=(id:string)=>remember<any[]>(`${id}:sounds`,30_000,async()=>(await rest(`/guilds/${id}/soundboard-sounds`))?.items??[]);
const memberOf=(id:string,user:string)=>remember(`${id}:member:${user}`,300_000,()=>rest(`/guilds/${id}/members/${user}`).catch((e:any)=>{if(e.status===404)return null;throw e;}));

export async function featuresOf(guildId:string){
  const g=await guild(guildId),has=(f:string)=>(g.features??[]).includes(f);
  return {roleIcons:has('ROLE_ICONS'),roleGradients:has('ENHANCED_ROLE_COLORS'),name:String(g.name),tier:Number(g.premium_tier??0)};
}
const picture=(guildId:string,member:any,user:string)=>member?.avatar?`https://cdn.discordapp.com/guilds/${guildId}/users/${user}/avatars/${member.avatar}.png?size=128`
  :member?.user?.avatar?`https://cdn.discordapp.com/avatars/${user}/${member.user.avatar}.png?size=128`:`https://cdn.discordapp.com/embed/avatars/${Number(BigInt(user)>>22n)%6}.png`;
const nameOf=(member:any)=>member?.nick??member?.user?.global_name??member?.user?.username??'Member';

/** Emojis from every server that both the bot and this member are in, their own server first. */
async function pickable(guildId:string,userId:string){
  const all:any[]=await remember('bot:guilds',600_000,()=>rest('/users/@me/guilds'));
  const ordered=[...all.filter(g=>g.id===guildId),...all.filter(g=>g.id!==guildId)].slice(0,12);
  const rows=await Promise.all(ordered.map(async g=>{
    try{
      if(g.id!==guildId&&!await memberOf(g.id,userId))return null;
      const list=(await emojisOf(g.id)).filter(e=>e.available!==false).map(e=>({id:String(e.id),name:String(e.name),animated:Boolean(e.animated)}));
      return {id:String(g.id),name:String(g.name),icon:g.icon?`https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64`:null,emojis:list};
    }catch{return null;}
  }));
  return rows.filter(r=>r&&r.emojis.length);
}
export async function customizationContext(guildId:string,userId:string){
  const [features,member,emojis,stickers,sounds,servers]=await Promise.all([featuresOf(guildId),memberOf(guildId,userId),emojisOf(guildId),stickersOf(guildId),soundsOf(guildId).catch(()=>[] as any[]),pickable(guildId,userId)]);
  const emojiSlots=[50,100,150,250][features.tier]??50,moving=emojis.filter(e=>e.animated).length;
  return {
    server:{name:features.name,roleIcons:features.roleIcons,roleGradients:features.roleGradients},
    me:{name:nameOf(member),avatar:picture(guildId,member,userId)},
    servers,
    stickers:stickers.map(s=>({id:String(s.id),name:String(s.name),format:Number(s.format_type)})),
    sounds:sounds.map(x=>({id:String(x.sound_id),name:String(x.name),volume:Number(x.volume??1),emoji:x.emoji_id?{id:String(x.emoji_id),name:String(x.emoji_name??'emoji'),animated:false}:x.emoji_name?{char:String(x.emoji_name),name:String(x.emoji_name)}:null})),
    free:{sound:Math.max(0,(SOUND_SLOTS[features.tier]??8)-sounds.length),emoji:Math.max(0,emojiSlots-(emojis.length-moving)),animated:Math.max(0,emojiSlots-moving),sticker:Math.max(0,([5,15,30,60][features.tier]??5)-stickers.length)},
  };
}
/** The picture of an emoji that this member can pick, for use as a role icon. */
export async function emojiPicture(guildId:string,userId:string,id:string){
  const found=(await pickable(guildId,userId)).flatMap(s=>s!.emojis).some(e=>e.id===id);
  if(!found)throw Object.assign(new Error('This emoji is not available.'),{statusCode:404});
  const r=await fetch(`https://cdn.discordapp.com/emojis/${id}.png?size=128`,{signal:AbortSignal.timeout(10_000)});
  if(!r.ok)throw Object.assign(new Error('Discord did not send this emoji.'),{statusCode:502});
  return Buffer.from(await r.arrayBuffer());
}
/** Throws when the server, or somebody's waiting request, already uses this name. */
export async function checkNewName(guildId:string,kind:string,name:string,except=''){
  const wanted=name.trim().toLowerCase(),group=kind==='STICKER'||kind==='SOUNDBOARD'?kind:'EMOJI',what=group==='STICKER'?'sticker':group==='SOUNDBOARD'?'sound':'emoji';
  const taken=(await (group==='STICKER'?stickersOf:group==='SOUNDBOARD'?soundsOf:emojisOf)(guildId)).some(x=>String(x.name).toLowerCase()===wanted);
  if(taken)throw Object.assign(new Error(`The server already has ${group==='EMOJI'?'an emoji':`a ${what}`} called ${name}. Choose another name.`),{statusCode:409});
  const waiting=await many<any>(`SELECT id FROM guild_media_requests WHERE guild_id=$1 AND status IN ('PENDING','PROCESSING') AND lower(name)=$2 AND (CASE WHEN kind IN ('STICKER','SOUNDBOARD') THEN kind ELSE 'EMOJI' END)=$3`,[guildId,wanted,group]);
  if(waiting.some(r=>String(r.id)!==except))throw Object.assign(new Error(`Another request already uses this ${what} name. Choose another name.`),{statusCode:409});
}

const hex=(n:any)=>`#${Number(n??0).toString(16).padStart(6,'0').toUpperCase()}`;
export function roleColours(r:any):{text:string;stops:string[]}{
  if(r.tertiary_color!=null)return {text:'Holographic',stops:[HOLOGRAPHIC.primary_color,HOLOGRAPHIC.secondary_color,HOLOGRAPHIC.tertiary_color].map(hex)};
  if(r.secondary_color==null)return {text:hex(r.primary_color),stops:[hex(r.primary_color)]};
  const pair=[hex(r.primary_color),hex(r.secondary_color)];if(r.gradient_direction==='RIGHT_TO_LEFT')pair.reverse();
  return {text:pair.join(' to '),stops:pair};
}
/** A bar in the role's colours, because an embed can only show one. */
export async function swatch(stops:string[]){
  const marks=stops.map((c,i)=>`<stop offset="${stops.length>1?i/(stops.length-1):0}" stop-color="${c}"/>`).join('');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="28"><defs><linearGradient id="g">${marks}</linearGradient></defs><rect width="480" height="28" rx="14" fill="url(#g)"/></svg>`)).png().toBuffer();
}
function send(channel:string,payload:any,files:Picture[]){
  const form=new FormData();form.set('payload_json',JSON.stringify({...payload,attachments:files.map((f,i)=>({id:i,filename:f.name}))}));
  files.forEach((f,i)=>form.set(`files[${i}]`,new Blob([new Uint8Array(f.bytes)]),f.name));
  return rest(`/channels/${channel}/messages`,{method:'POST',body:form});
}
type Card={userId:string;title:string;fields:Fields;colour:number;thumbnail?:Buffer|null;image?:Buffer|null;imageType?:'gif'|'png';sound?:{bytes:Buffer;mime:string}|null};
async function card(guildId:string|null,c:Card){
  const files:Picture[]=[];if(c.thumbnail)files.push({bytes:c.thumbnail,name:'icon.png'});if(c.image)files.push({bytes:c.image,name:`preview.${c.imageType??'png'}`});
  // Discord shows a player for a sound that is attached next to the embed.
  if(c.sound)files.push({bytes:c.sound.bytes,name:c.sound.mime==='audio/ogg'?'clip.ogg':'clip.mp3'});
  const member=guildId?await memberOf(guildId,c.userId).catch(()=>null):null;
  const embed={title:c.title,color:c.colour||0x5865f2,...(member?{author:{name:nameOf(member),icon_url:picture(guildId!,member,c.userId)}}:{}),
    fields:[{name:'Member',value:`<@${c.userId}>`,inline:true},...c.fields.map(([name,value])=>({name,value:String(value).slice(0,1000)||'None',inline:true}))],
    ...(c.thumbnail?{thumbnail:{url:'attachment://icon.png'}}:{}),...(c.image?{image:{url:`attachment://preview.${c.imageType??'png'}`}}:{}),timestamp:new Date().toISOString()};
  return {embed,files};
}
/** Asks Admiralty to decide. Returns the message, or null when it could not be posted; the request stays on the dashboard either way. */
export async function postReview(guildId:string,settings:any,c:Card&{kind:'role'|'media';id:string}):Promise<string|null>{
  const {embed,files}=await card(guildId,c),ping=settings?.custom_role_approval_role_id;
  try{
    const sent=await send(settings.custom_role_approval_channel_id,{
      content:ping?`<@&${ping}>`:undefined,embeds:[{...embed,footer:{text:`Request ${c.id.slice(0,8)}`}}],
      components:[{type:1,components:[{type:2,style:3,label:'Approve',custom_id:`membership:${c.kind}:approve:${c.id}`},{type:2,style:4,label:'Decline',custom_id:`membership:${c.kind}:decline:${c.id}`}]}],
      allowed_mentions:{parse:[],roles:ping?[ping]:[]}},files);
    return String(sent.id);
  }catch(e:any){console.warn('[customization] the review message could not be posted',e?.message);return null;}
}
/** Takes the buttons away and writes who decided. */
export async function finishReview(channel:string|null|undefined,message:string|null|undefined,approved:boolean,reviewerId:string,note:string|null){
  if(!channel||!message)return;
  try{
    const old=await rest(`/channels/${channel}/messages/${message}`),e=old.embeds?.[0]??{};
    // Pictures in an edited embed have to be named as attachments again.
    const own=(p:any)=>p?.url?{url:`attachment://${new URL(p.url).pathname.split('/').at(-1)}`}:undefined;
    const fields=[...(e.fields??[]),{name:approved?'Approved by':'Declined by',value:`<@${reviewerId}>`,inline:true},...(note?[{name:'Reason',value:note.slice(0,1000)}]:[])];
    await rest(`/channels/${channel}/messages/${message}`,{method:'PATCH',body:JSON.stringify({content:'',components:[],allowed_mentions:{parse:[]},
      embeds:[{title:e.title,author:e.author,color:approved?0x23a55a:0xda373c,fields,thumbnail:own(e.thumbnail),image:own(e.image),footer:e.footer,timestamp:e.timestamp}]})});
  }catch(e:any){console.warn('[customization] the review message could not be updated',e?.message);}
}
export async function logApproval(kind:'role'|'media',c:Card&{reviewerId:string;guildId?:string}){
  try{
    const {embed,files}=await card(c.guildId??process.env.DISCORD_GUILD_ID??null,{...c,fields:[...c.fields,['Approved by',`<@${c.reviewerId}>`]]});
    await send(LOGS[kind],{embeds:[embed],allowed_mentions:{parse:[]}},files);
  }catch(e:any){console.warn('[customization] the approval could not be logged',e?.message);}
}

/** The moves that put a role directly below another one. Discord orders roles from the bottom, starting at 0. */
export function placeBelow(roles:{id:string;position:number}[],roleId:string,anchorId:string){
  // Roles can share a position. Discord then shows the older one higher.
  const order=[...roles].sort((a,b)=>a.position-b.position||(BigInt(a.id)<BigInt(b.id)?1:-1)),role=order.find(r=>r.id===roleId),anchor=order.find(r=>r.id===anchorId);
  if(!role||!anchor||role===anchor)return [];
  if(order[order.indexOf(anchor)-1]===role&&role.position<anchor.position)return [];
  const next=order.filter(r=>r!==role);next.splice(next.indexOf(anchor),0,role);
  // Keep the positions that are in use, so that roles above the bot, which it cannot move, stay as they are.
  const used=order.map(r=>r.position),slots=new Set(used).size===used.length?used:used.map((_,i)=>i);
  return next.map((r,i)=>({id:r.id,position:slots[i],was:r.position})).filter(r=>r.position!==r.was).map(({id,position})=>({id,position}));
}
