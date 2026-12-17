import {createHash} from 'node:crypto';
import {db,many,oneOrNone} from '@bom/db';
import {withDmMute} from '@bom/shared';
import {redis} from '@bom/redis';
import {sendBotDm} from './dmDelivery.js';
import {canDiscordDm} from './notifications.js';
const row=(components:any[])=>({type:1,components});
const base=()=>String(process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');
const stamp=(v:any)=>{const n=Math.floor(new Date(v).getTime()/1000);return Number.isFinite(n)?`<t:${n}:f> · <t:${n}:R>`:'Time not set';};
const day=(d:Date,tz:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const STICKY_DATE='2000-01-01';
const STICKY_FOOTER_PREFIX='BOM sticky ';
const V2_FLAG=32768;
const STICKY_PAGE_SIZE=4;
const isoDate=(v:any)=>{if(!v)return '';if(v instanceof Date)return v.toISOString().slice(0,10);return String(v).slice(0,10);};
const escMd=(v:any)=>String(v??'').replace(/[\\*_`~|]/g,'\\$&');
function normalizeV2Component(raw:any):any{
 const c=typeof raw?.toJSON==='function'?raw.toJSON():raw;
 if(!c||typeof c!=='object')return null;
 if(c.type===10)return {type:10,content:String(c.content??'')};
 if(c.type===14)return {type:14,divider:c.divider??true,spacing:c.spacing??1};
 if(c.type===1)return {type:1,components:(c.components??[]).map(normalizeV2Component).filter(Boolean)};
 if(c.type===2){
  const out:any={type:2,style:Number(c.style)};
  if(c.label!==undefined)out.label=c.label;
  const cid=c.custom_id??c.customId;
  if(cid)out.custom_id=String(cid);
  if(c.url)out.url=String(c.url);
  if(c.disabled)out.disabled=true;
  return out;
 }
 if(c.type===17){
  const out:any={type:17,components:(c.components??[]).map(normalizeV2Component).filter(Boolean)};
  const accent=c.accent_color??c.accentColor;
  if(accent!==undefined&&accent!==null)out.accent_color=accent;
  return out;
 }
 return c;
}
function hasStickyMarker(comps:any):boolean{
 if(!Array.isArray(comps))return false;
 for(const raw of comps){
  const c=typeof raw?.toJSON==='function'?raw.toJSON():raw;
  if(!c)continue;
  if(c.type===10&&String(c.content??'').includes(STICKY_FOOTER_PREFIX))return true;
  if(Array.isArray(c.components)&&hasStickyMarker(c.components))return true;
 }
 return false;
}
const payloadFingerprint=(p:any)=>createHash('sha256').update(JSON.stringify({flags:Number(p.flags??0)&V2_FLAG,components:(p.components??[]).map(normalizeV2Component)})).digest('hex');
function messageFingerprint(msg:any){
 const flags=Number(msg.flags?.bitfield??msg.flags??0)&V2_FLAG;
 const components=(msg.components??[]).map(normalizeV2Component);
 return createHash('sha256').update(JSON.stringify({flags,components})).digest('hex');
}
export function nightlyCutoff(now:Date,tz:string,hour:number){let date=day(now,tz);const currentHour=Number(new Intl.DateTimeFormat('en-US',{timeZone:tz,hour:'2-digit',hourCycle:'h23'}).format(now));if(currentHour<hour)date=new Date(Date.parse(date+'T12:00:00Z')-86400000).toISOString().slice(0,10);const [y,m,d]=date.split('-').map(Number),target=Date.UTC(y,m-1,d,hour);let value=target;for(let n=0;n<3;n++){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));const represented=Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second);value+=target-represented;}return {date,at:new Date(value)};}
export function createPBOperations(client:any,guildId:string,api:any,manager:any){
 let running=false;
 let stickySyncPromise:Promise<void>|null=null;
 let stickyResync=false;
 const selfStickyIds=new Set<string>();
 let channelCache:{at:number;ids:string[]}|null=null;
 async function settings(){return oneOrNone<any>('SELECT * FROM pb_experience_settings WHERE guild_id=$1',[guildId]);}
 async function stickyChannels():Promise<string[]>{
  if(channelCache&&Date.now()-channelCache.at<15_000)return channelCache.ids;
  const cfg=await settings().catch(()=>null);
  const ids=[...new Set([cfg?.officer_channel_id,cfg?.alliance_channel_id].filter(Boolean).map(String))];
  channelCache={at:Date.now(),ids};
  return ids;
 }
 function isStickyMessage(msg:any):boolean{
  if(!msg)return false;
  if(selfStickyIds.has(String(msg.id)))return true;
  if(Array.isArray(msg.embeds)&&msg.embeds.some((e:any)=>String(e?.footer?.text??'').startsWith(STICKY_FOOTER_PREFIX)))return true;
  if(hasStickyMarker(msg.components))return true;
  return false;
 }
 async function digest(uid:string,force=false){
  if(!await canDiscordDm(uid,'battles'))return;
  if(!force&&await redis.get(`pb:digest:backoff:${guildId}:${uid}`))return;
  const [cfg,rows]=await Promise.all([settings(),many<any>(`SELECT b.id,b.port_name,b.starts_at,b.status,s.signup_status,s.confirmed_ship,s.fleet_pending,s.horn_duty,s.flare_duty FROM pb_signups s JOIN pb_battles b ON b.id=s.battle_id WHERE s.guild_id=$1 AND s.user_id=$2 AND b.status IN('OPEN','CLOSED') ORDER BY b.starts_at,b.id`,[guildId,uid])]);
  const saved=await oneOrNone<any>('SELECT * FROM pb_signup_digest WHERE guild_id=$1 AND user_id=$2',[guildId,uid]);if(!rows.length&&!saved)return;
  const fingerprint=createHash('sha256').update(JSON.stringify({rows,horn:cfg?.horn_guide_url,flare:cfg?.flare_guide_url})).digest('hex');if(!force&&saved?.fingerprint===fingerprint)return;
  const fields=rows.slice(0,20).map(s=>({name:`${s.port_name} · ${s.signup_status}`,value:`${stamp(s.starts_at)}\nShip: **${s.confirmed_ship||'Awaiting assignment'}**\nHorn: ${s.horn_duty||'None'} · Flare: ${s.flare_duty||'None'}`}));
  const payload={embeds:[{title:'Your Port Battle Signups',color:0xD6A83A,description:rows.length?`Your live signup overview.${rows.length>20?' More signups are listed on the dashboard.':''}`:'You have no remaining active Port Battle signups.',fields}],components:[row([{type:2,style:2,label:'Refresh my signups',custom_id:'pbops:digest'},...(base()?[{type:2,style:5,label:'Open Port Battles',url:base()+'/dashboard/port-battles'}]:[])]),...(cfg?.horn_guide_url||cfg?.flare_guide_url?[row([...(cfg.horn_guide_url?[{type:2,style:5,label:'Horn Build Guide',url:cfg.horn_guide_url}]:[]),...(cfg.flare_guide_url?[{type:2,style:5,label:'Flare Build Guide',url:cfg.flare_guide_url}]:[])])]:[])],allowedMentions:{parse:[]}};
  const user=await client.users.fetch(uid);let message:any=null;
  if(saved?.message_id&&saved.channel_id){const channel=await client.channels.fetch(saved.channel_id).catch(()=>null);message=await channel?.messages?.fetch(saved.message_id).catch((e:any)=>{if(Number(e.code)===10008||Number(e.code)===10003)return null;throw e;});}
  if(message)await message.edit(withDmMute(payload,uid));else message=await sendBotDm(user,payload);
  if(!message?.id)return;
  await db.query(`INSERT INTO pb_signup_digest(guild_id,user_id,message_id,channel_id,fingerprint) VALUES($1,$2,$3,$4,$5) ON CONFLICT(guild_id,user_id) DO UPDATE SET message_id=EXCLUDED.message_id,channel_id=EXCLUDED.channel_id,fingerprint=EXCLUDED.fingerprint,updated_at=now()`,[guildId,uid,message.id,message.channelId??message.channel?.id,fingerprint]);
 }
 async function deleteSavedRows(guild:any,fallbackChannel:any,rows:any[]){
  for(const r of rows){
   const ch=String(r.channel_id)===String(fallbackChannel?.id)?fallbackChannel:await guild.channels.fetch(String(r.channel_id)).catch(()=>null);
   if(ch?.isTextBased()){
    const msg=await ch.messages.fetch(String(r.message_id)).catch((e:any)=>{if(Number(e.code)===10008||Number(e.code)===10003)return null;return null;});
    if(msg)await msg.delete().catch(()=>{});
   }
  }
 }
 async function syncStickyPromptsInner(){
  const cfg=await settings();if(!cfg)return;
  const battles=await many<any>(
   `SELECT b.*,r.result AS review_result,r.report_submitted_at
    FROM pb_battles b
    LEFT JOIN pb_battle_reviews r ON r.battle_id=b.id
    WHERE b.guild_id=$1
      AND b.created_at>=$2
      AND b.starts_at IS NOT NULL
      AND b.starts_at<=now()
      AND b.status IN('OPEN','CLOSED','FINISHED')
      AND r.report_submitted_at IS NULL
    ORDER BY b.starts_at ASC,b.id ASC`,
   [guildId,cfg.activated_at],
  );
  const guild=await client.guilds.fetch(guildId).catch(()=>null);if(!guild)return;
  for(const kind of ['officer','alliance'] as const){
   const channelId=kind==='officer'?cfg.officer_channel_id:cfg.alliance_channel_id;
   const sameAsOfficer=kind==='alliance'&&channelId&&cfg.officer_channel_id&&String(channelId)===String(cfg.officer_channel_id);
   const saved=await many<any>('SELECT * FROM pb_nightly_messages WHERE guild_id=$1 AND kind=$2 ORDER BY night,page',[guildId,kind]);
   if(!channelId||sameAsOfficer){
    if(saved.length){await deleteSavedRows(guild,null,saved);await db.query('DELETE FROM pb_nightly_messages WHERE guild_id=$1 AND kind=$2',[guildId,kind]);}
    continue;
   }
   const list=battles;
   if(!list.length&&!saved.length)continue;
   const channel=await guild.channels.fetch(String(channelId)).catch(()=>null);
   if(!channel?.isTextBased())continue;

   if(!list.length){
    await deleteSavedRows(guild,channel,saved);
    await db.query('DELETE FROM pb_nightly_messages WHERE guild_id=$1 AND kind=$2',[guildId,kind]);
    continue;
   }

   const legacyOrOtherChannel=saved.filter((r:any)=>isoDate(r.night)!==STICKY_DATE||String(r.channel_id)!==String(channel.id));
   if(legacyOrOtherChannel.length){
    await deleteSavedRows(guild,channel,legacyOrOtherChannel);
    for(const r of legacyOrOtherChannel){
     await db.query('DELETE FROM pb_nightly_messages WHERE guild_id=$1 AND night=$2 AND kind=$3 AND page=$4',[guildId,r.night,kind,r.page]);
    }
   }

   const stickySaved=saved
    .filter((r:any)=>isoDate(r.night)===STICKY_DATE&&String(r.channel_id)===String(channel.id))
    .sort((a:any,b:any)=>Number(a.page)-Number(b.page));

   const pageCount=Math.ceil(list.length/STICKY_PAGE_SIZE);
   const payloads=Array.from({length:pageCount},(_,page)=>{
    const group=list.slice(page*STICKY_PAGE_SIZE,page*STICKY_PAGE_SIZE+STICKY_PAGE_SIZE);
    const marker=`${STICKY_FOOTER_PREFIX}${kind} ${page}`;
    const pageSuffix=pageCount>1?` (${page+1}/${pageCount})`:'';
    const title=kind==='officer'?'Pending Port Battle Results & AARs':'After Action Reports & Screenshots Needed';
    const description=kind==='officer'
     ?'Select the winner, upload battle screenshots / AARs, or click **No Screenshots** if screenshots are lost. This card stays at the bottom until all battles are closed out.'
     :'Upload battle report screenshots and submit AARs below. This card clears automatically once all reports are completed.';
    const inner:any[]=[{type:10,content:`## ${title}${pageSuffix}\n${description}`}];
    for(const b of group){
     const hasResult=Boolean(b.review_result&&b.review_result!=='UNKNOWN');
     const statusLine=kind==='officer'
      ?(!hasResult?'\nStatus: **Needs winner & AAR screenshots**':`\nStatus: Marked **${escMd(b.review_result)}** · Waiting for AAR & screenshots`)
      :'';
     inner.push({type:14,divider:true,spacing:1});
     inner.push({type:10,content:`### ${escMd(b.port_name)}\n${escMd(b.attacker)} vs ${escMd(b.defender)} · ${stamp(b.starts_at)}${statusLine}`});
     let btns:any[]=[];
     if(kind==='officer'){
      const aarBtn=base()?[{type:2,style:5,label:(hasResult?`Upload Screenshots / AAR · ${b.port_name}`:'Upload AAR').slice(0,80),url:base()+`/dashboard/after-action-reports?battle=${b.id}`}]:[];
      const noShotBtn={type:2,style:2,label:(hasResult?'Close (No Screenshots)':'No Screenshots').slice(0,80),custom_id:`pbops:NO_AAR:${b.id}`};
      const resultBtns=!hasResult
       ?['WIN','DRAW','LOSS'].map((result,idx)=>({type:2,style:result==='WIN'?3:result==='LOSS'?4:2,label:(idx===0?`Win · ${b.port_name}`:result[0]+result.slice(1).toLowerCase()).slice(0,80),custom_id:`pbops:${result}:${b.id}`}))
       :[];
      btns=[...resultBtns,...aarBtn,noShotBtn].slice(0,5);
     }else if(base()){
      btns=[{type:2,style:5,label:`Upload AAR · ${b.port_name}`.slice(0,80),url:base()+`/dashboard/after-action-reports?battle=${b.id}`}];
     }
     if(btns.length)inner.push(row(btns));
    }
    inner.push({type:10,content:`-# ${marker}`});
    return {
     flags:V2_FLAG,
     components:[{type:17,accent_color:0xD6A83A,components:inner}],
     allowedMentions:{parse:[]},
    };
   });

   const existingMsgs=stickySaved.length===payloads.length
    ?await Promise.all(stickySaved.map((r:any)=>channel.messages.fetch(String(r.message_id)).catch((e:any)=>{if(Number(e.code)===10008)return null;throw e;})))
    :[];

   let shouldRepost=existingMsgs.length!==payloads.length||existingMsgs.some((m:any)=>!m||!(Number(m.flags?.bitfield??m.flags??0)&V2_FLAG));
   if(!shouldRepost&&existingMsgs.length>0){
    const lastId=String(existingMsgs[existingMsgs.length-1].id);
    const idSet=new Set(existingMsgs.map((m:any)=>String(m.id)));
    const newer=await channel.messages.fetch({after:lastId,limit:20}).catch(()=>null);
    if(newer?.some?.((m:any)=>!m.system&&!idSet.has(String(m.id))))shouldRepost=true;
   }

   if(!shouldRepost){
    for(let page=0;page<payloads.length;page++){
     const msg=existingMsgs[page],payload=payloads[page];
     if(messageFingerprint(msg)!==payloadFingerprint(payload))await msg.edit({...payload,content:null,embeds:[]});
    }
   }else{
    for(const m of existingMsgs)if(m)await m.delete().catch(()=>{});
    if(existingMsgs.length===0&&stickySaved.length>0)await deleteSavedRows(guild,channel,stickySaved);
    await db.query('DELETE FROM pb_nightly_messages WHERE guild_id=$1 AND night=$2 AND kind=$3',[guildId,STICKY_DATE,kind]);
    for(let page=0;page<payloads.length;page++){
     const msg=await channel.send(payloads[page]);
     if(msg?.id){
      selfStickyIds.add(String(msg.id));
      if(selfStickyIds.size>100){const first=selfStickyIds.values().next().value;if(first)selfStickyIds.delete(first);}
      await db.query(`INSERT INTO pb_nightly_messages(guild_id,night,kind,page,channel_id,message_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(guild_id,night,kind,page) DO UPDATE SET message_id=EXCLUDED.message_id,channel_id=EXCLUDED.channel_id`,[guildId,STICKY_DATE,kind,page,channel.id,msg.id]);
     }
    }
   }
  }
 }
 async function syncStickyPrompts(){
  if(!client.isReady())return;
  if(stickySyncPromise){stickyResync=true;return stickySyncPromise;}
  stickySyncPromise=(async()=>{
   do{
    stickyResync=false;
    await syncStickyPromptsInner();
   }while(stickyResync);
  })().finally(()=>{stickySyncPromise=null;});
  return stickySyncPromise;
 }
 async function sweep(){if(running||!client.isReady())return;running=true;const lock=`pb:operations:${guildId}`;if(!await redis.set(lock,'1','EX',120,'NX')){running=false;return;}try{const rows=await many<any>(`SELECT DISTINCT user_id FROM pb_signups s JOIN pb_battles b ON b.id=s.battle_id WHERE s.guild_id=$1 AND user_id IS NOT NULL AND b.status IN('OPEN','CLOSED') UNION SELECT user_id FROM pb_signup_digest WHERE guild_id=$1`,[guildId]);for(const r of rows)await digest(r.user_id).catch(async(e:any)=>{await redis.set(`pb:digest:backoff:${guildId}:${r.user_id}`,'1','EX',600);console.warn('[pb-digest]',r.user_id,e.message);});await syncStickyPrompts();}finally{await redis.del(lock);running=false;}}
 async function interaction(i:any){const id=String(i.customId??'');if(!id.startsWith('pbops:'))return false;const [,action,battleId]=id.split(':');
  if(action==='digest'){await i.deferReply(i.guildId?{flags:64}:{});await digest(i.user.id,true);await i.editReply('Your signup overview was refreshed.');return true;}
  if(action==='withdraw'){await i.deferReply({flags:64});const rows=await many<any>(`SELECT b.id,b.port_name FROM pb_battles b JOIN pb_signups s ON s.battle_id=b.id WHERE b.guild_id=$1 AND s.user_id=$2 AND b.status='OPEN' ORDER BY b.starts_at LIMIT 25`,[guildId,i.user.id]);await i.editReply({content:rows.length?'Choose the Port Battle you can no longer attend.':'You have no open signups.',components:rows.length?[row([{type:3,custom_id:'pbops:withdraw-choice',placeholder:'Choose signup to remove',options:rows.map(b=>({label:b.port_name,value:b.id}))}])]:[]});return true;}
  if(action==='withdraw-choice'){await i.deferReply({flags:64});await api(`/port-battles/${i.values[0]}/signup`,i.user.id,{method:'DELETE'});await i.editReply('Your signup was removed.');await digest(i.user.id,true);return true;}
  if(['WIN','DRAW','LOSS'].includes(action)){if(i.guildId!==guildId||!await manager(i)){await i.reply({content:'Port Battle manager access required.',flags:64});return true;}await i.deferReply({flags:64});await api(`/port-battles/${battleId}/result`,i.user.id,{method:'POST',body:JSON.stringify({result:action,requireOpen:true})});await syncStickyPrompts();await i.editReply(`Battle marked **${action.toLowerCase()}**. Upload screenshots & submit the AAR to finish closing it out (or click **Close (No Screenshots)** if you don't have screenshots).`);return true;}
  if(action==='NO_AAR'){if(i.guildId!==guildId||!await manager(i)){await i.reply({content:'Port Battle manager access required.',flags:64});return true;}await i.deferReply({flags:64});await api(`/port-battles/${battleId}/aar/close-without-screenshots`,i.user.id,{method:'POST',body:JSON.stringify({})});await syncStickyPrompts();await i.editReply('Closed out this battle without screenshots and cleared it from the pending AAR list. You can still add screenshots later from Battle Reports.');return true;}
  return false;
 }
 return {sweep,interaction,syncStickyPrompts,stickyChannels,isStickyMessage};
}
