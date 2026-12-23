import {randomBytes,createHash} from 'node:crypto';
import {Redis} from 'ioredis';
import {getSession} from '@/lib/session';
export const runtime='nodejs';
let client:Redis|undefined;
const json=(o:unknown,status=200)=>Response.json(o,{status,headers:{'Cache-Control':'private, no-store'}});
const plain=(s:string)=>new Response(s,{headers:{'Cache-Control':'private, no-store','Content-Type':'text/plain; charset=utf-8'}});
const env=process.env;
const prefix='misfit:'+env.DISCORD_GUILD_ID+':';
const allowed=['en','es','ko','zh','pt','de','fr','ru','ja','tr','uk','it'];
async function access(id:string){
 const r=await fetch((env.INTERNAL_API_URL||'http://127.0.0.1:4100')+'/v1/access',{
 headers:{'x-internal-token':env.INTERNAL_API_TOKEN!,'x-discord-user-id':id},cache:'no-store',signal:AbortSignal.timeout(6000)});
 if(!r.ok)return false;
 const a=await r.json();return Boolean(a.access&&!a.guestOnly&&!a.pbOnly&&!a.allianceOnly);
}
export async function POST(req:Request,{params}:{params:Promise<{action:string}>}){
 const {action}=await params;
 if(!env.REDIS_URL||!env.DISCORD_GUILD_ID||!env.INTERNAL_API_TOKEN||!env.PUBLIC_DASHBOARD_URL)return json({},503);
 const origin=new URL(env.PUBLIC_DASHBOARD_URL).origin;
 if(new URL(req.url).hostname!==new URL(origin).hostname&&req.headers.get('host')!==new URL(origin).host)return json({},403);
 if(Number(req.headers.get('content-length')??9999)>4096)return json({},413);
 const db=client??=new Redis(env.REDIS_URL,{maxRetriesPerRequest:1,commandTimeout:3500});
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
  const [channel,verified,view]=await db.mget('music:user-voice:'+id,prefix+'checked:'+id,prefix+'view:'+id);
  if(!verified){
   if(!await access(id)){await db.set(device,'revoked','EX',43200);return json({},403);}
   await db.set(prefix+'checked:'+id,'1','EX',90);
  }
  if(!channel)return plain('Misfit   ·   Join a Discord voice channel');
  const now=Date.now();
  await db.zadd(prefix+'listeners',now+7500,id);
  const frame=JSON.parse(view||'{}');
  if(frame.channel!==channel||frame.time<now-2800)return plain('Waiting for an available music bot…');
  return plain(frame.text);
 }
 if(req.headers.get('origin')!==origin)return json({},403);
 const user=await getSession();if(!user||!await access(user.id))return json({},403);
 const id=user.id,settings=prefix+'pref:'+id,linked=prefix+'linked:'+id;
 const b=await req.json();
 if(action==='save'){
  if(!allowed.includes(b.lang)||!Array.isArray(b.roles)||b.roles.length>20||
    b.roles.some((r:unknown)=>typeof r!=='string'||!/^\d{16,21}$/.test(r)))return json({},400);
  const pref={lang:b.lang,roles:[...new Set(b.roles)],speak:b.speak===true};
  await db.set(settings,JSON.stringify(pref));
  await db.del(prefix+'view:'+id);
  if(b.code){
   if(!/^[a-f0-9]{16}$/.test(b.code))return json({},400);
   const hash=await db.getdel(prefix+'code:'+b.code);
   if(!hash||await db.get(prefix+'pending:'+hash)!==b.code)return json({error:'Code expired. Check the overlay for a new one.'},409);
   const old=await db.get(linked);
   if(old)await db.set(prefix+'device:'+old,'revoked','EX',43200);
   await db.multi().set(prefix+'device:'+hash,id,'EX',43200).set(linked,hash,'EX',43200).del(prefix+'pending:'+hash).exec();
  }
 }else if(action==='disconnect'){
  const old=await db.get(linked);
  if(old)await db.set(prefix+'device:'+old,'revoked','EX',43200);
  await db.del(linked);await db.zrem(prefix+'listeners',id);
 }else if(action!=='load')return json({},404);
 const [p,catalog,channel,connected]=await db.mget(settings,prefix+'roles','music:user-voice:'+id,linked);
 return json({pref:JSON.parse(p||'{"lang":"en","roles":[],"speak":false}'),catalog:JSON.parse(catalog||'[]'),channel,connected:!!connected});
}
