// Shows the Port Battle schedule inside allied guilds' own Discord servers.
// Each guild gives us a channel webhook. We post one message through it and then only ever edit that message, so the
// channel is never flooded. A new message is posted only if someone deletes ours.
import {createHash,randomUUID} from 'node:crypto';
import {db,decryptCredential,encryptCredential,many,oneOrNone} from '@bom/db';
import {battleArtworkKey,battleArtworkRecords} from '@bom/shared/battle-artwork';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

const API='https://discord.com/api/v10/webhooks';
const MAX_PER_GUILD=3,SHOWN=5;
const key=(v:any)=>String(v??'').trim().toUpperCase();
type Fetcher=typeof fetch;

/** Accepts only a Discord webhook address, and keeps just its parts: the request URL is always rebuilt on discord.com. */
export function parseWebhookUrl(value:any){
 let u:URL;try{u=new URL(String(value??'').trim());}catch{return null;}
 if(u.protocol!=='https:'||!/^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/.test(u.hostname)||u.username||u.port)return null;
 const m=/^\/api\/(?:v\d+\/)?webhooks\/(\d{15,22})\/([\w-]{40,120})\/?$/.exec(u.pathname),thread=u.searchParams.get('thread_id');
 return m?{id:m[1],token:m[2],threadId:thread&&/^\d{15,22}$/.test(thread)?thread:null}:null;
}
const plain=(v:any,max=80)=>String(v??'').replace(/[\\`*_~|<>@\[\]()#]/g,'').replace(/\s+/g,' ').trim().slice(0,max);
const ordinal=(n:any)=>{const r=Number(n);return r?`${r}${r===1?'st':r===2?'nd':r===3?'rd':'th'} rate`:'';};
/** Who the schedule message is posted as: the allied guild's own name (and logo, if one is set in the Guild Catalogue). */
export function webhookIdentity(tag:string,guild?:{name?:string,logoUrl?:string}|null){
 // Discord rejects webhook names containing "discord" or "clyde".
 const name=plain(guild?.name,80),safe=name&&!/discord|clyde/i.test(name)?name:plain(tag,80)||'Band of Misfits';
 const logo=String(guild?.logoUrl??'').trim();
 return {username:safe,...(/^https:\/\/\S+$/i.test(logo)?{avatar_url:logo}:{})};
}
/**
 * What a posted message can't change by editing: who it's from, and its layout. "v2" is the Components v2 layout;
 * messages posted before it are replaced once.
 */
export const identityKey=(m:{username?:string,avatar_url?:string})=>`v2\n${m.username??''}\n${m.avatar_url??''}`;

const V2=1<<15,SILENT=1<<12;
const text=(content:string)=>({type:10,content});
const link=(label:string,url:string)=>({type:2,style:5,label,url});
const divider=()=>({type:14,divider:true,spacing:2});

/**
 * The message allied servers see, as one Components v2 card: a header, then each battle with its banner, the
 * matchup, time, size and signups, and a Sign up button. Discord timestamps show every reader their own clock, and
 * the countdowns tick without edits.
 */
export function scheduleMessage(battles:any[],dashboard:string,identity:{username:string,avatar_url?:string}={username:'Band of Misfits'}){
 const base=dashboard.replace(/\/$/,''),shown=battles.slice(0,SHOWN),more=battles.length-shown.length;
 const parts:any[]=[text(`## Port battle schedule\n-# ${battles.length?`${battles.length} upcoming battle${battles.length===1?'':'s'}, kept`:'Kept'} up to date by Band of Misfits.`)];
 if(!battles.length)parts.push(divider(),text('No port battles are scheduled right now. New ones appear here as soon as they\'re posted.'));
 for(const b of shown){
  const port=plain(b.port_name)||'Unknown port',att=plain(b.attacker,40)||'TBD',def=plain(b.defender,40)||'TBD';
  const at=b.starts_at?Math.floor(+new Date(b.starts_at)/1000):null,host=plain(b.signup_guild||'BOM',20);
  const signed=Number(b.signups)||0,confirmed=Number(b.confirmed)||0,open=b.status==='OPEN';
  parts.push(divider());
  if(b.banner)parts.push({type:12,items:[{media:{url:b.banner},description:`Battle of ${port}: ${att} attacking ${def}`}]});
  const body=text([
   `### ${port}`,
   `**${att}** vs **${def}**`,
   at?`<t:${at}:F> (<t:${at}:R>)`:'Time to be announced',
   [ordinal(b.rate),b.team_size?`${b.team_size}v${b.team_size}`:'',`hosted by ${host}`].filter(Boolean).join(' · '),
   open?`${signed} signed up · ${confirmed} confirmed`:`Signups closed · ${signed} signed up`,
  ].join('\n'));
  parts.push(open&&base?{type:9,components:[body],accessory:link('Sign up',`${base}/dashboard/port-battles?battle=${b.id}`)}:body);
 }
 const note=text(`-# ${more>0?`${more} more battle${more===1?'':'s'} on the dashboard. `:''}Times are shown in your own time zone.`);
 parts.push(divider(),base?{type:9,components:[note],accessory:link('All port battles',`${base}/dashboard/port-battles`)}:note);
 return {...identity,allowed_mentions:{parse:[] as string[]},flags:V2,components:[{type:17,accent_color:0xe3a93f,components:parts}]};
}
export const messageHash=(m:any)=>createHash('sha256').update(JSON.stringify(m)).digest('hex');
const activeBattles=(guildId:string)=>many<any>(`SELECT b.id,b.port_name,b.attacker,b.defender,b.starts_at,b.rate,b.team_size,b.signup_guild,b.status,COUNT(s.id)::int signups,COUNT(s.id) FILTER (WHERE s.confirmed_ship IS NOT NULL)::int confirmed FROM pb_battles b LEFT JOIN pb_signups s ON s.battle_id=b.id WHERE b.guild_id=$1 AND b.status IN ('OPEN','CLOSED') AND (b.starts_at IS NULL OR b.starts_at>now()-interval '60 minutes') GROUP BY b.id ORDER BY COALESCE(b.starts_at,'infinity'::timestamptz),b.created_at`,[guildId]);

const busy=new Map<string,Promise<any>>();
/** One sync at a time per webhook, so a manual refresh and the timer can never both post. */
function exclusive<T>(id:string,fn:()=>Promise<T>):Promise<T>{const next=(busy.get(id)??Promise.resolve()).then(fn,fn);const tail=next.catch(()=>{}).then(()=>{if(busy.get(id)===tail)busy.delete(id);});busy.set(id,tail);return next;}

export function makeWebhookSync({guildId,alliedTags,alliedGuilds=async()=>[],catalogue=async()=>({saved:[],defaults:undefined}),artDir=join(process.cwd(),'data/pb-art'),dashboard=process.env.PUBLIC_DASHBOARD_URL??'',fetcher=fetch}:{guildId:string;alliedTags:()=>Promise<string[]>;alliedGuilds?:()=>Promise<any[]>;catalogue?:()=>Promise<{saved:any[],defaults?:any[]}>;artDir?:string;dashboard?:string;fetcher?:Fetcher}){
 /** A battle's banner, once the bot has drawn it (it does when the signup is posted). */
 async function withBanners(battles:any[]){
  const base=dashboard.replace(/\/$/,'');if(!base||!battles.length)return battles;
  const {saved,defaults}=await catalogue().catch(()=>({saved:[] as any[],defaults:undefined}));
  return battles.map(b=>{const k=battleArtworkKey(b,battleArtworkRecords(b,saved,defaults));return existsSync(join(artDir,`${k}.png`))?{...b,banner:`${base}/pb-art/${k}.png`}:b;});
 }
 const call=(row:any,method:string,path:string,body?:any)=>{const q=new URLSearchParams({...(method==='POST'?{wait:'true'}:{}),...(method==='DELETE'?{}:{with_components:'true'}),...(row.thread_id?{thread_id:row.thread_id}:{})}).toString();return fetcher(`${API}/${row.webhook_id}/${decryptCredential(row.token_ciphertext)}${path}${q?'?'+q:''}`,{method,headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15_000)});};
 const save=(id:string,v:any)=>db.query('UPDATE pb_alliance_webhooks SET message_id=$2,content_hash=$3,status=$4,last_error=$5,retry_at=$6,posted_as=COALESCE($7,posted_as),last_synced_at=CASE WHEN $4=\'OK\' THEN now() ELSE last_synced_at END WHERE id=$1',[id,v.message_id??null,v.content_hash??null,v.status,v.error??null,v.retry_at??null,v.posted_as??null]);
 async function removeMessage(row:any){if(row.message_id)await call(row,'DELETE',`/messages/${row.message_id}`).catch(()=>null);}
 async function one(id:string,battles:any[],guilds:Map<string,any>,allied:Set<string>,force:boolean|'refresh'){
  const row=await oneOrNone<any>('SELECT * FROM pb_alliance_webhooks WHERE id=$1 AND guild_id=$2',[id,guildId]);if(!row)return null;
  // A guild that leaves the alliance stops seeing the schedule. It resumes by itself if they return.
  if(!allied.has(key(row.ally_tag))){if(row.status!=='PAUSED'){await removeMessage(row);await save(id,{status:'PAUSED',error:`${row.ally_tag} is not marked as an ally.`});}return 'PAUSED';}
  if(force!==true&&(row.status==='DISCONNECTED'||(row.retry_at&&+new Date(row.retry_at)>Date.now())))return row.status;
  const message=scheduleMessage(battles,dashboard,webhookIdentity(row.ally_tag,guilds.get(key(row.ally_tag)))),as=identityKey(message);
  const hash=messageHash(message);if(!force&&row.status==='OK'&&row.message_id&&row.content_hash===hash)return 'OK';
  const keep={message_id:row.message_id,content_hash:row.content_hash},later=(ms:number)=>new Date(Date.now()+ms);
  try{
   let r:Response|null=null;
   // An edit can't change who a message is from, so a new name or logo replaces the message once.
   if(row.message_id&&row.posted_as!==as){await removeMessage(row);row.message_id=null;}
   if(row.message_id){r=await call(row,'PATCH',`/messages/${row.message_id}`,{components:message.components,allowed_mentions:message.allowed_mentions});
    // 10008: our message was deleted. Any other 404 means the webhook itself is gone.
    if(r.status===404){const e:any=await r.clone().json().catch(()=>({}));if(e.code===10008)r=null;}}
   // Posts silently (no notification). Edits never notify.
   if(!r)r=await call(row,'POST','',{...message,flags:V2|SILENT});
   if(r.ok){const sent:any=await r.json().catch(()=>({}));await save(id,{message_id:sent.id??row.message_id,content_hash:hash,status:'OK',posted_as:as});return 'OK';}
   if(r.status===401||r.status===404){await save(id,{status:'DISCONNECTED',error:'The webhook was deleted in Discord. Create a new one and connect it again.'});return 'DISCONNECTED';}
   if(r.status===429){const e:any=await r.json().catch(()=>({}));await save(id,{...keep,status:row.status==='OK'?'OK':'ERROR',error:'Discord asked us to slow down. Retrying shortly.',retry_at:later(Math.min(3_600_000,Math.max(5000,Number(e.retry_after??30)*1000)))});return 'RETRY';}
   await save(id,{...keep,status:'ERROR',error:r.status>=500?'Discord is having problems. Retrying.':`Discord refused the update (${r.status}).`,retry_at:later(r.status>=500?60_000:900_000)});return 'ERROR';
  }catch{await save(id,{...keep,status:'ERROR',error:'Discord could not be reached. Retrying.',retry_at:later(60_000)});return 'ERROR';}
 }
 /** force=true: a person pressed Sync now. force='refresh': the 10-minute check, which re-edits even unchanged messages but still respects backoff. */
 async function sync(ids?:string[],force:boolean|'refresh'=false){
  const rows=ids?ids.map(id=>({id})):await many<any>('SELECT id FROM pb_alliance_webhooks WHERE guild_id=$1 ORDER BY created_at',[guildId]);if(!rows.length)return;
  const [raw,tags,list]=await Promise.all([activeBattles(guildId),alliedTags(),alliedGuilds().catch(()=>[])]),allied=new Set(tags.map(key)),battles=await withBanners(raw);
  const guilds=new Map<string,any>((list??[]).map((g:any)=>[key(g.tag),g]));
  for(const {id} of rows)await exclusive(id,()=>one(id,battles,guilds,allied,force));
 }
 return {sync,remove:(row:any)=>exclusive(row.id,async()=>{const now=await oneOrNone<any>('SELECT * FROM pb_alliance_webhooks WHERE id=$1',[row.id]);if(now){await removeMessage(now);await db.query('DELETE FROM pb_alliance_webhooks WHERE id=$1 AND guild_id=$2',[row.id,guildId]);}})};
}

export function registerAllianceWebhooks(app:any,{guildId,selfServiceGuild,requireMember,userId,isOfficer,allyTags,alliedTags,alliedGuilds,catalogue,artDir,dashboard,fetcher=fetch}:any){
 const engine=makeWebhookSync({guildId,alliedTags,alliedGuilds,catalogue,artDir,dashboard,fetcher});
 /** BOM officers manage every connection. An allied scheduler manages the ones they added, for guilds they may schedule for. */
 async function who(req:any,reply:any){const access=await requireMember(req,reply);if(!access?.member)return null;
  // On My Guild, even a BOM administrator needs a current role in the selected guild.
  if(req.params.roleId!==undefined){
   const id=String(req.params.roleId),uid=userId(req);
   const guild=/^\d{15,22}$/.test(id)?await selfServiceGuild?.(guildId,uid,id):null;
   if(!guild){reply.code(403).send({error:'guild_required',message:'Only leaders and officers of this guild can manage its connections.'});return null;}
   const tag=(await alliedTags()).find((t:string)=>key(t)===key(guild.tag));
   if(!tag){reply.code(403).send({error:'guild_unavailable',message:'Ask an administrator to mark your guild as allied in the Port Battles catalogue.'});return null;}
   return {officer:false,self:true,tags:[tag],uid};
  }
  const officer=await isOfficer(access,userId(req)),tags:string[]=officer?await alliedTags():await allyTags(access);if(!officer&&!tags.length){reply.code(403).send({error:'alliance_scheduler_required',message:'You need the alliance scheduler role to connect a Discord server.'});return null;}return {officer,tags,uid:userId(req)};}
 const mine=(w:any,row:any)=>w.officer||((w.self||row.created_by===w.uid)&&w.tags.some((t:string)=>key(t)===key(row.ally_tag)));
 const view=(r:any)=>({id:r.id,tag:r.ally_tag,name:r.webhook_name,status:r.status,error:r.last_error,lastSyncedAt:r.last_synced_at});
 async function owned(req:any,reply:any){const w=await who(req,reply);if(!w)return null;const id=String(req.params.id),row=/^[0-9a-f-]{36}$/i.test(id)?await oneOrNone<any>('SELECT * FROM pb_alliance_webhooks WHERE guild_id=$1 AND id=$2',[guildId,id]):null;if(!row||!mine(w,row)){reply.code(404).send({error:'connection_not_found',message:'That connection no longer exists.'});return null;}return row;}
 for(const base of ['/v1/wosb/alliance-webhooks','/v1/alliance/self/:roleId/webhooks']){
 app.get(base,async(req:any,reply:any)=>{const w=await who(req,reply);if(!w)return;return {connections:(await many<any>('SELECT * FROM pb_alliance_webhooks WHERE guild_id=$1 ORDER BY ally_tag,created_at',[guildId])).filter(r=>mine(w,r)).map(view)};});
 app.post(base,async(req:any,reply:any)=>{
  const w=await who(req,reply);if(!w)return;const tag=w.tags.find((t:string)=>key(t)===key(req.body?.tag)),hook=parseWebhookUrl(req.body?.url);
  if(!tag)return reply.code(400).send({error:'invalid_guild',message:'Choose one of the allied guilds.'});
  if(!hook)return reply.code(400).send({error:'invalid_webhook',message:'Paste the full webhook URL from Discord. It starts with https://discord.com/api/webhooks/.'});
  if(await oneOrNone('SELECT id FROM pb_alliance_webhooks WHERE guild_id=$1 AND webhook_id=$2',[guildId,hook.id]))return reply.code(409).send({error:'already_connected',message:'That webhook is already connected.'});
  if(Number((await oneOrNone<any>('SELECT COUNT(*)::int n FROM pb_alliance_webhooks WHERE guild_id=$1 AND upper(ally_tag)=upper($2)',[guildId,tag]))?.n)>=MAX_PER_GUILD)return reply.code(409).send({error:'too_many_connections',message:`${tag} already has ${MAX_PER_GUILD} channels connected. Remove one first.`});
  let r:Response;try{r=await fetcher(`${API}/${hook.id}/${hook.token}`,{signal:AbortSignal.timeout(10_000)});}catch{return reply.code(502).send({error:'discord_unreachable',message:'Discord could not be reached. Try again in a minute.'});}
  if(!r.ok)return reply.code(400).send({error:'invalid_webhook',message:r.status===429||r.status>=500?'Discord is busy. Try again in a minute.':'Discord does not recognize that webhook. Copy the URL again.'});
  const info:any=await r.json().catch(()=>({})),id=randomUUID();
  const added=await db.query('INSERT INTO pb_alliance_webhooks(id,guild_id,ally_tag,webhook_id,webhook_name,token_ciphertext,thread_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(guild_id,webhook_id) DO NOTHING',[id,guildId,tag,hook.id,plain(info.name),encryptCredential(hook.token),hook.threadId,w.uid]);
  if(!added.rowCount)return reply.code(409).send({error:'already_connected',message:'That webhook is already connected.'});
  await engine.sync([id],true);return view(await oneOrNone<any>('SELECT * FROM pb_alliance_webhooks WHERE id=$1',[id]));
 });
 app.post(base+'/:id/sync',async(req:any,reply:any)=>{const row=await owned(req,reply);if(!row)return;await engine.sync([row.id],true);return view(await oneOrNone<any>('SELECT * FROM pb_alliance_webhooks WHERE id=$1',[row.id]));});
 app.delete(base+'/:id',async(req:any,reply:any)=>{const row=await owned(req,reply);if(!row)return;await engine.remove(row);return {ok:true};});
 }
 return engine;
}
