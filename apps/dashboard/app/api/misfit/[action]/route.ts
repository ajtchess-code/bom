import {randomBytes,createHash} from 'node:crypto';
import {Redis} from 'ioredis';
import {getSession} from '@/lib/session';
export const runtime='nodejs';
let client:Redis|undefined;
const json=(o:unknown,status=200)=>Response.json(o,{status,headers:{'Cache-Control':'private, no-store'}});
const plain=(s:string,extra:Record<string,string>={})=>new Response(s,{headers:{'Cache-Control':'private, no-store','Content-Type':'text/plain; charset=utf-8',...extra}});
const env=process.env;
const prefix='misfit:'+env.DISCORD_GUILD_ID+':';
// Pub/Sub is transient. Never SET caption text, even with an expiry, since
// the host persists Redis keys in snapshots. Each process keeps one frame per listener.
const frames=new Map<string,{channel:string,time:number,text:string,note?:string}>();
// The last text each listener received, and requests waiting for something newer.
const served=new Map<string,string>();
const waiting=new Map<string,Set<()=>void>>();
function notify(id:string){for(const wake of waiting.get(id)??[])wake();}
function change(id:string,ms:number,signal:AbortSignal){
 return new Promise<void>(resolve=>{
  const group=waiting.get(id)??new Set<()=>void>();
  const done=()=>{
   clearTimeout(timer);signal.removeEventListener('abort',done);
   group.delete(done);if(!group.size&&waiting.get(id)===group)waiting.delete(id);
   resolve();
  };
  const timer=setTimeout(done,ms);
  signal.addEventListener('abort',done);
  waiting.set(id,group.add(done));
 });
}
let subscriber:Redis|undefined;
function subscribe(db:Redis){
 if(subscriber)return;
 const sub=subscriber=db.duplicate();
 sub.on('message',(_topic:string,raw:string)=>{
  try{
   const {id,channel,time,text,note}=JSON.parse(raw);
   if(typeof id!=='string'||typeof channel!=='string'||typeof text!=='string'||text.length>4096||
      !Number.isFinite(time)||Math.abs(Date.now()-time)>3000)return;
   if((frames.get(id)?.time??0)>time)return;
   frames.set(id,{channel,time,text,note});
   if(served.get(id)!==text)notify(id);
  }catch{/* ignore malformed frames */}
 });
 sub.on('close',()=>frames.clear());
 sub.on('error',()=>{});
 sub.subscribe(prefix+'live').catch(()=>{sub.disconnect();if(subscriber===sub)subscriber=undefined;});
}
function latest(id:string,channel:string|null){
 const frame=frames.get(id);
 if(frame&&frame.channel===channel&&frame.time>Date.now()-2800)return frame;
 frames.delete(id);return null;
}
const sweep=setInterval(()=>{
 for(const [id,frame] of frames)if(frame.time<=Date.now()-2800){frames.delete(id);served.delete(id);}
},500);
sweep.unref();
const allowed=['en','es','ko','ru','zh','fr','de'];
type Pref={lang:string,spoken?:string,roles:string[],speak:boolean};
const defaults:Pref={lang:'en',roles:[],speak:true};
function preference(raw:string|null):Pref{
 const pref={...defaults,...JSON.parse(raw||'{}')};
 if(!allowed.includes(pref.lang))pref.lang='en';
 return pref;
}
// The desktop, voice notices, Discord and this page can all save settings. Apply
// one change to the newest copy, so that none of them undoes another.
async function amend(db:Redis,id:string,edit:(pref:Pref)=>Pref){
 const key=prefix+'pref:'+id;
 for(let attempt=0;attempt<4;attempt++){
  const prior=await db.get(key);
  const next=edit(preference(prior));
  if(await db.eval("if (redis.call('get',KEYS[1]) or '')~=ARGV[1] then return 0 end redis.call('set',KEYS[1],ARGV[2]) return 1",1,key,prior||'',JSON.stringify(next)))return next;
 }
 throw Error('Settings changed at the same time');
}
// Lets the desktop menu tick the current choices.
const choices=(pref:Pref)=>({'X-Misfit-Language':pref.lang,
 'X-Misfit-Spoken':pref.spoken??(pref.lang==='en'?'en':'auto')});
async function access(id:string){
 const r=await fetch((env.INTERNAL_API_URL||'http://127.0.0.1:4100')+'/v1/access',{
 headers:{'x-internal-token':env.INTERNAL_API_TOKEN!,'x-discord-user-id':id},cache:'no-store',signal:AbortSignal.timeout(6000)});
 if(!r.ok)return false;
 const a=await r.json();return Boolean(a.access&&!a.guestOnly&&!a.pbOnly&&!a.allianceOnly);
}
async function eligible(db:Redis,id:string,channel:string|null){
 if(!channel)return false;
 const snapshot=JSON.parse(await db.get(prefix+'speakers')||'null');
 return snapshot?.role==='1585400457042591755'&&snapshot.until>Date.now()&&snapshot.channels?.[id]===channel;
}
async function health(db:Redis,id:string,channel:string|null){
 const frame=latest(id,channel);
 if(frame)return {active:true,reason:frame.note||'Voice connected'};
 const [failure,...workers]=await db.mget(prefix+'reason:'+id,...Array.from({length:7},(_,i)=>prefix+'worker:'+(i+1)));
 const block=JSON.parse(failure||'{}');
 const ready=workers.some(x=>x==='idle'||x==='captions'||x==='music');
 const reason=!ready&&workers.includes('decoder-error')?'Opus self-test failed. Reinstall the Misfit voice dependencies.':
  !ready&&workers.includes('startup-error')?'Voice worker startup failed. Check the worker extension log.':
  !ready&&!env.MISFIT_LOCAL_TOKEN?'Local voice service not configured':
  !ready&&env.MISFIT_ENABLED?.trim()&&!/^(1|true|yes|on)$/i.test(env.MISFIT_ENABLED.trim())?'Misfit disabled on host':
  !workers.some(Boolean)?'No Misfit workers online. Check host startup.':
  !channel?'Join a Discord voice channel':
  block.channel===channel?block.reason:
  !ready&&workers.includes('occupied')?'Voice workers already connected. Check for stale bot sessions.':
  !workers.includes('idle')?'All available voice bots are busy':'Waiting for voice connection…';
 return {active:false,reason};
}
const lifetime=30*86400;
async function link(db:Redis,id:string,hash:string,code:string,ttl:number){
 const linked=prefix+'linked:'+id;
 if(await db.get(prefix+'pending:'+hash)!==code)return false;
 // Only one browser grant can consume a pending request. Only the current device is valid.
 const claimed=await db.getdel(prefix+'code:'+code);
 if(claimed!==hash)return false;
 const old=await db.get(linked);
 const tx=db.multi();
 if(old&&old!==hash)tx.set(prefix+'device:'+old,'revoked','EX',lifetime);
 await tx.set(prefix+'device:'+hash,id,'EX',ttl).set(linked,hash,'EX',ttl).del(prefix+'pending:'+hash).exec();
 await db.set(prefix+'pref:'+id,JSON.stringify(defaults),'NX');
 return true;
}
export async function POST(req:Request,{params}:{params:Promise<{action:string}>}){
 const {action}=await params;
 if(!env.REDIS_URL||!env.DISCORD_GUILD_ID||!env.INTERNAL_API_TOKEN||!env.PUBLIC_DASHBOARD_URL)return json({},503);
 const origin=new URL(env.PUBLIC_DASHBOARD_URL).origin;
 if(new URL(req.url).hostname!==new URL(origin).hostname&&req.headers.get('host')!==new URL(origin).host)return json({},403);
 if(Number(req.headers.get('content-length')??9999)>4096)return json({},413);
 const db=client??=new Redis(env.REDIS_URL,{maxRetriesPerRequest:1,commandTimeout:3500});
 if(action==='exchange'){
  const body=await req.text();
  if(!/^[0-9a-f]{128}$/.test(body))return json({},400);
  const hash=createHash('sha256').update(body.slice(0,64)).digest('hex');
  const grant=await db.getdel(prefix+'grant:'+body.slice(64));
  if(!grant)return json({},409);
  const {id,code,device}=JSON.parse(grant);
  if(hash!==device||!await link(db,id,hash,code,lifetime))return json({},403);
  await db.set(prefix+'paired:'+id+':'+code,'1','EX',100);
  return plain('OK');
 }
 if(action==='choose'){
  // Sent by the desktop's right-click menu: device key, 'o' or 's', language.
  const match=/^([0-9a-f]{64})([os])(en|es|ko|ru|zh|fr|de|auto)$/.exec(await req.text());
  if(!match||(match[2]==='o'&&match[3]==='auto'))return json({},400);
  const hash=createHash('sha256').update(match[1]).digest('hex');
  const id=await db.get(prefix+'device:'+hash);
  if(!id||id==='revoked'||await db.get(prefix+'linked:'+id)!==hash)return json({},401);
  if(!await access(id))return json({},403);
  const pref=await amend(db,id,p=>match[2]==='o'?{...p,lang:match[3]}:{...p,spoken:match[3]});
  frames.delete(id);notify(id);
  return plain('OK',choices(pref));
 }
 if(action==='live'){
  const key=await req.text();
  if(!/^[0-9a-f]{64}$/.test(key))return json({},400);
  const hash=createHash('sha256').update(key).digest('hex');
  const device=prefix+'device:'+hash;
  const id=await db.get(device);
  if(!id){
   const pending=prefix+'pending:'+hash;
   let code=await db.get(pending);
   if(!code){
    const bucket=prefix+'limit:'+Math.floor(Date.now()/60000);
    const count=await db.incr(bucket);if(count===1)await db.expire(bucket,120);
    if(count>100)return json({},429);
    code=randomBytes(8).toString('hex');
    await db.multi().set(pending,code,'EX',300).set(prefix+'code:'+code,hash,'EX',300).exec();
   }
   return plain('@'+code);
  }
  if(id==='revoked')return plain('Disconnected   ·   Restart Misfit to pair again');
  const [linked,channel,verified,saved]=await db.mget(prefix+'linked:'+id,'music:user-voice:'+id,prefix+'checked:'+id,prefix+'pref:'+id);
  if(linked!==hash)return plain('Disconnected   ·   Restart Misfit to pair again');
  if(!verified){
   if(!await access(id)){await db.set(device,'revoked','EX',43200);return json({},403);}
   await db.set(prefix+'checked:'+id,'1','EX',90);
  }
  const now=Date.now();
  await db.zadd(prefix+'listeners',now+7500,id);
  let headers=choices(preference(saved));
  if(!channel)return plain('Misfit   ·   Join a Discord voice channel',headers);
  subscribe(db);
  let frame=latest(id,channel);
  // Hold a repeat request until the text changes, so captions go out as they arrive.
  const deadline=now+2000;
  while(frame&&frame.text===served.get(id)&&Date.now()<deadline&&!req.signal.aborted){
   await change(id,deadline-Date.now(),req.signal);
   frame=latest(id,channel);
   // A language picked during the hold must not come back as the old one.
   if(!frame)headers=choices(preference(await db.get(prefix+'pref:'+id)));
  }
  if(!frame){served.delete(id);return plain((await health(db,id,channel)).reason,headers);}
  served.set(id,frame.text);
  return plain(frame.text,headers);
 }
 if(req.headers.get('origin')!==origin)return json({},403);
 const user=await getSession();if(!user||!await access(user.id))return json({},403);
 const id=user.id,settings=prefix+'pref:'+id,linked=prefix+'linked:'+id;
 const b=await req.json();
 if(action==='test'){
  const channel=await db.get('music:user-voice:'+id);
  if(!channel||!await db.get(linked)||Number(await db.zscore(prefix+'listeners',id)||0)<=Date.now())
   return json({error:'Open your paired Misfit desktop app and join a voice channel first.'},409);
  if(b.start===true){
   if(!await eligible(db,id,channel))return json({error:'The voice test requires the designated speaker role in your current channel.'},403);
   if(!await db.set(prefix+'cooldown:'+id,'1','EX',30,'NX'))return json({error:'Please wait 30 seconds before testing again.'},429);
   await db.set(prefix+'test:'+id,channel,'EX',30);
  }else await db.del(prefix+'test:'+id);
  return json({ok:true});
 }
 if(action==='provider'){
  if(!env.MISFIT_LOCAL_TOKEN)return json({message:'Local engine unavailable. Check host startup and MISFIT_ENABLED.'});
  const messages:Record<string,string>={
   starting:'Local engine starting.',installing:'Installing local model dependencies.',
   speech:'Loading local Whisper speech recognition.',translation:'Loading local translation model.',
   'ready-wasm':'Local speech and translation models passed startup checks using WebAssembly. Try the voice test.',
   checking:'Running local model checks.',ready:'Local speech and translation models passed startup checks. Try the voice test.',
   memory:'Less than 2 GiB was free at model startup. Free memory before restarting Misfit.',
   failed:'Local model setup failed. Check the misfit-local startup log.'
  };
  try{
   const response=await fetch('http://127.0.0.1:'+Number(env.MISFIT_LOCAL_PORT)+'/status',{
    headers:{Authorization:'Bearer '+env.MISFIT_LOCAL_TOKEN},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(3000)});
   if(response.ok)return json({message:messages[await response.text()]||'Local engine status unknown.'});
  }catch{}
  return json({message:'Cannot reach the local engine. Check the misfit-local process.'});
 }
 if(action==='status'){
  subscribe(db);
  const [channel,device]=await db.mget('music:user-voice:'+id,linked);
  const score=await db.zscore(prefix+'listeners',id);
  const state=await health(db,id,channel);
  const canSpeak=await eligible(db,id,channel);
  return json({canSpeak,testing:canSpeak&&await db.get(prefix+'test:'+id)===channel,connected:!!device,channel,desktop:Number(score)>Date.now(),...state});
 }
 if(action==='connect'){
  if(typeof b.code!=='string'||!/^[a-f0-9]{16}$/.test(b.code))return json({},400);
  const device=await db.get(prefix+'code:'+b.code);
  if(!device||await db.get(prefix+'pending:'+device)!==b.code)return json({error:'Connection expired. Open the dashboard from the Misfit tray icon.'},409);
  const grant=randomBytes(32).toString('hex');
  await db.set(prefix+'grant:'+grant,JSON.stringify({id,code:b.code,device}),'EX',90);
  return json({grant});
 }
 if(action==='save'){
  if(b.lang!==undefined&&!allowed.includes(b.lang))return json({},400);
  if(b.spoken!==undefined&&b.spoken!=='auto'&&!allowed.includes(b.spoken))return json({},400);
  // Compatibility for the original 0.1 overlay. Never connect just by following a browser link.
  if(b.code){
   if(!/^[a-f0-9]{16}$/.test(b.code))return json({},400);
   const hash=await db.get(prefix+'code:'+b.code);
   if(!hash||!await link(db,id,hash,b.code,43200))return json({error:'Code expired. Check the overlay for a new one.'},409);
  }
  await amend(db,id,p=>({...p,roles:[],
   ...(b.lang===undefined?{}:{lang:b.lang}),
   ...(b.spoken===undefined?{}:{spoken:b.spoken}),
   speak:b.speak===false?false:b.voiceChanged===true?b.speak===true:p.speak!==false}));
  frames.delete(id);
 }else if(action==='disconnect'){
  const old=await db.get(linked);
  if(old)await db.set(prefix+'device:'+old,'revoked','EX',lifetime);
  frames.delete(id);await db.del(linked);await db.del(prefix+'test:'+id);await db.zrem(prefix+'listeners',id);
 }else if(action!=='load')return json({},404);
 const [p,channel,connected]=await db.mget(settings,'music:user-voice:'+id,linked);
 const pairedRequest=typeof b.request==='string'&&/^[0-9a-f]{16}$/.test(b.request)&&!!await db.get(prefix+'paired:'+id+':'+b.request);
 return json({pairedRequest,pref:preference(p),channel,connected:!!connected});
}
