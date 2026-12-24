import {joinVoiceChannel,VoiceConnectionStatus,entersState,EndBehaviorType} from '@discordjs/voice';
import opus from './decoder.mjs';
import {randomUUID} from 'node:crypto';
import {receive} from "./relay.mjs";
import {speakerRole,shareClaim,shareRenew,shareEnd,plan,rooms,frame,clean,claimScript,renewScript,releaseScript} from './core.mjs';
import {speech} from './speech.mjs';

export function start({client,redis,keys,guildId,workerId,busy,shared}){
 const env=process.env,allow=new Set((env.MISFIT_CHANNEL_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
 if(!env.REDIS_URL||!env.MISFIT_LOCAL_TOKEN||workerId==='8')return;
 const db=redis.duplicate({commandTimeout:2500,maxRetriesPerRequest:1});
 db.on('error',()=>{});
 const prefix='misfit:'+guildId+':',lease=keys.workerLease(workerId),limit=Math.min(32,Math.max(1,Number(env.MISFIT_STREAM_LIMIT)||12));
 const listeners=prefix+'listeners';
 let room=null,retry=0,heartbeat=0;
 const guild=client.guilds.cache.get(guildId);if(!guild){console.warn('[misfit] Worker missing configured guild',workerId);return;}
 console.info('[misfit] Worker '+workerId+' ready for voice discovery using '+opus.name);
 const seat=prefix+'seat:'+workerId,ready=prefix+'shared:'+workerId;
 const music=()=>shared?.current();
 let closing=false;
 async function disclose(r){
  const present=new Set([...r.channel.members.values()].filter(m=>!m.user?.bot).map(m=>m.id));
  const notice=await r.channel.send({content:'**Misfit live captions** · Only speakers with <@&'+speakerRole+'> are captioned on the BOM host. No recordings are saved. Exclude your voice below or in Misfit Companion.',
   allowedMentions:{parse:[]},flags:4096,components:[{type:1,components:[
    {type:2,style:2,label:'Exclude my voice',custom_id:'misfit:exclude'},
    {type:2,style:2,label:'Restore my voice',custom_id:'misfit:restore'}
   ]}]});
  if(room!==r){void notice?.delete?.().catch(()=>{});return;}
  void r.notice?.delete?.().catch(()=>{});
  r.notice=notice;r.notified=present;r.announcedAt=Date.now();
 }
 client.on?.('interactionCreate',async interaction=>{
  if(!interaction.isButton()||interaction.guildId!==guildId||interaction.message.author.id!==client.user.id||
     !['misfit:exclude','misfit:restore'].includes(interaction.customId))return;
  try{
   await interaction.deferReply({flags:64});
   const speak=interaction.customId==='misfit:restore';
   const key=prefix+'pref:'+interaction.user.id;
   for(let attempt=0;attempt<3;attempt++){
    const prior=await db.get(key);
    const pref=JSON.parse(prior||'{"lang":"en","roles":[]}');
    const changed=await db.eval("if (redis.call('get',KEYS[1]) or '')~=ARGV[1] then return 0 end redis.call('set',KEYS[1],ARGV[2]) return 1",1,key,prior||'',JSON.stringify({...pref,speak}));
    if(changed){
     await interaction.editReply(speak?'Your speech can be captioned in BOM voice channels again.':'Your voice is excluded from captions for others across BOM channels.');
     return;
    }
   }
   throw Error();
  }catch{await interaction.editReply('Could not save your choice. Please try again.').catch(()=>{});}
 });
 function close(r){
  if(room!==r)return;
  room=null;
  void r.notice?.delete?.().catch(()=>{});
  for(const s of r.inputs.values())s.destroy();
  for(const s of r.streams.values())s.stop();
  for(const s of r.draining.values())s.stop();
  r.draining.clear();
  r.lines.clear();r.streams.clear();r.jobs.clear();r.byId.clear();
  try{r.voice?.destroy();}catch{}
  if(!r.shared){void db.eval(releaseScript,2,lease,r.key,r.owner).catch(()=>{});return;}
  closing=true;
  void (async()=>{
   try{
    const alone=await db.eval(shareEnd,4,lease,r.key,seat,ready,r.owner);
    if(!music()&&r.player&&(alone||!await db.get(r.key)))await shared.leave(r.player);
   }finally{
    await db.eval(releaseScript,4,lease,r.key,seat,ready,r.owner);
   }
  })().catch(()=>console.warn('[misfit] Session cleanup deferred to lease expiry')).finally(()=>{closing=false;});
 }
 function subscribe(r,id){
  if(room!==r||r.inputs.has(id)||!r.byId.has(id))return;
  if(r.channel.members.get(id)?.user?.bot!==false)return;
  const input=r.voice.receiver.subscribe(id,{end:{behavior:EndBehaviorType.AfterInactivity,duration:380}});
  r.inputs.set(id,input);
  let decoder;
  function end(){
   decoder?.delete?.();decoder=undefined;
   if(r.inputs.get(id)!==input)return;
   r.inputs.delete(id);
   for(const [key,s] of r.streams)if(key.startsWith(id+'/')&&!s.ending){s.ending=true;s.finish();}
  }
  input.once('close',end);input.once('end',end);input.on('error',()=>{
   r.warning='Discord audio receive error · Check DAVE';r.warnUntil=Date.now()+8000;end();
  });
  input.on('data',packet=>{
   if(room!==r||Date.now()>r.valid||!client.isReady()||guild.members.me?.voice.channelId!==r.channel.id)return;
   const speaker=guild.members.cache?.get(id)??r.channel.members.get(id);
   if(speaker?.user?.bot!==false||guild.voiceStates.cache.get(id)?.channel?.id!==r.channel.id)return;
   if(!r.byId.has(id))return;
   if(!decoder){
    try{decoder=new opus.OpusEncoder(48000,1);}
    catch{r.warning='Audio decoder unavailable';r.warnUntil=Date.now()+8000;return;}
   }
   let pcm;
   for(const j of r.byId.get(id)||[]){
    if(![...j.targets.keys()].some(uid=>guild.voiceStates.cache.get(uid)?.channel?.id===r.channel.id))continue;
    let stream=r.streams.get(j.key);
    if(!stream||stream.closed||stream.ending){
     if(Date.now()<r.backoff)continue;
     // A speaker can resume while the previous utterance still has final tokens in flight.
     if(stream?.ending&&!stream.closed){
      r.draining.get(j.key)?.stop();
      r.draining.set(j.key,stream);
     }
     r.streams.delete(j.key);
     for(const [key,s] of r.draining)if(s.closed)r.draining.delete(key);
     if(r.streams.size+r.draining.size>=limit&&r.draining.size){
      const [key,old]=r.draining.entries().next().value;
      old.stop();r.draining.delete(key);
     }
     for(const [key,s] of r.streams)if(s.closed)r.streams.delete(key);
     if(r.streams.size>=limit){
      const worst=[...r.streams.entries()].sort((a,b)=>b[1].priority-a[1].priority)[0];
      r.warning='Stream limit reached';r.warnUntil=Date.now()+3000;
      if(worst[1].priority<=j.priority)continue;
      worst[1].stop();r.streams.delete(worst[0]);
     }
     try{
      const sequence=++r.sequence;
      stream=speech(j.lang,text=>{
       if(room!==r||!r.jobs.has(j.key)||!text.trim())return;
       if(r.streams.get(j.key)!==stream&&r.draining.get(j.key)!==stream)return;
       if((r.lines.get(j.key)?.sequence??0)<=sequence){
        r.lines.set(j.key,{text,at:Date.now(),sequence});
        wake();
       }
      },(code)=>{
       if(room!==r||r.streams.get(j.key)!==stream)return;
       r.warning=code===429?'Local captions busy · Dropping stale speech':
        code===503?'Local models unavailable · Check dashboard':'Local translation error';
       r.warnUntil=r.backoff=Date.now()+(code===429?1500:5000);},undefined,j.spoken);
      stream.spoken=j.spoken;stream.priority=j.priority;r.streams.set(j.key,stream);
     }catch{r.warning='Unable to open translation stream';r.warnUntil=r.backoff=Date.now()+5000;continue;}
    }
    try{pcm??=decoder.decode(packet);stream.send(pcm);stream.lastAudio=Date.now();}catch{r.warning='Voice packet lost';r.warnUntil=Date.now()+2000;}
   }
  });
 }
 async function join(channel,viewers){
  const active=music();
  if(!channel||active&&active.channelId!==channel.id||!active&&!channel.joinable)return false;
  if(!channel.permissionsFor(client.user)?.has(['ViewChannel','Connect','SendMessages'])){
   if(active)await db.set(prefix+'separate:'+channel.id,'1','EX',120);
   return false;
  }
  const stillWanted=()=>rooms(guild,viewers,allow).has(channel.id);
  const key=prefix+'channel:'+channel.id,owner='misfit:'+workerId+':'+randomUUID();
  const quarantine='music:worker:'+workerId+':quarantine';
  const fallback=prefix+'separate:'+channel.id;
  const useShared=shared&&!await db.get(fallback);
  if(active&&(!active.player||!useShared))return false;
  if(useShared){
   if(!await db.eval(shareClaim,5,lease,key,seat,quarantine,'music:voice-room:'+channel.id,owner,active?.roomId||'',workerId))return false;
  }else if(!await db.eval(claimScript,3,lease,key,quarantine,owner))return false;
  const r=room={shared:useShared,channel,key,owner,streams:new Map(),draining:new Map(),sequence:0,inputs:new Map(),lines:new Map(),jobs:new Map(),byId:new Map(),valid:0,backoff:0};
  if((!active&&(busy()||guild.members.me?.voice.channelId))||!stillWanted()){close(r);return false;}
  let announced=false;
  try{
   await disclose(r);
   announced=true;
   if(room!==r||(!useShared&&(!await db.eval(renewScript,2,lease,key,owner)||busy())))throw Error();
   if(!stillWanted()){close(r);return false;}
   if(useShared){
    const Socket=shared.Socket??(await import('ws')).default;
    const player=active?.player??await shared.join(channel.id);
    r.player=player;
    if(room!==r||!stillWanted()){close(r);return false;}
    r.voice=await receive(shared.endpoint(player),guildId,client.user.id,Socket,()=>{
     void db.set(fallback,'1','EX',120).catch(()=>{});
     retry=Date.now()+15000;close(r);
    },id=>room===r&&r.byId.has(id)&&channel.members.get(id)?.user?.bot===false);
    if(!await db.eval(shareRenew,4,lease,key,seat,ready,owner,workerId)){close(r);return false;}
   }else{
   r.voice=joinVoiceChannel({guildId,channelId:channel.id,adapterCreator:guild.voiceAdapterCreator,selfDeaf:false,selfMute:true,group:'misfit-'+workerId,daveEncryption:true});
   r.voice.on('error',()=>close(r));
   r.voice.on(VoiceConnectionStatus.Disconnected,()=>close(r));
   await entersState(r.voice,VoiceConnectionStatus.Ready,9000);
   }
   r.voice.receiver.speaking.on('start',id=>subscribe(r,id));
   return true;
  }catch{
   if(useShared)await db.set(fallback,'1','EX',120).catch(()=>{});
   close(r);retry=Date.now()+15000;
   for(const id of viewers)await db.set(prefix+'reason:'+id,JSON.stringify({channel:channel.id,reason:announced?'Voice connection failed. Check permissions and DAVE.':'Bot could not post the voice disclosure. Check Send Messages.'}),'EX',12);
   console.warn('[misfit] Check voice permissions, channel notices, DAVE and connectivity for worker',workerId);
   return false;
  }
 }
 async function tick(){
  const now=Date.now();
  if(!client.isReady()){if(room)close(room);return;}
  if(now>=heartbeat){
   heartbeat=now+5000;
   await db.set(prefix+'worker:'+workerId,room?'captions':busy()?'music':guild.members.me?.voice.channelId?'occupied':'idle','EX',16);
  }
  if(closing)return;
  if(busy()&&!shared){if(room)close(room);return;}
  if(room&&music()&&music().channelId!==room.channel.id){close(room);return;}
  await db.zremrangebyscore(listeners,'-inf',now);
  const ids=await db.zrangebyscore(listeners,now,'+inf');
  const channels=rooms(guild,ids,allow);
  if(!room&&ids.length){
   // Short-lived reasons are per listener and never contain voice data.
   for(const id of ids){
    const c=guild.voiceStates.cache.get(id)?.channel;
    if(!c)continue;
    const reason=c.type!==2?'Join a regular voice channel':
     allow.size&&!allow.has(c.id)?'Channel excluded by server settings':
     !c.permissionsFor(client.user)?.has(['ViewChannel','Connect','SendMessages'])?'Bot needs View Channel, Connect and Send Messages':
     !c.joinable?'Channel full or bot cannot join':
     !c.members.has(id)?'Discord member missing from worker cache':'';
    if(reason)await db.set(prefix+'reason:'+id,JSON.stringify({channel:c.id,reason}),'EX',5);
   }
  }
  if(!room){
   if(now<retry||(!music()&&guild.members.me?.voice.channelId))return;
   for(const [cid,viewers] of channels){
    if(await join(guild.channels.cache.get(cid),viewers)||closing||Date.now()<retry)break;
   }
   return;
  }
  const r=room,cid=r.channel.id,viewers=channels.get(cid);
  if(!viewers||guild.members.me?.voice.channelId!==cid){close(r);return;}
  const renewed=r.shared?await db.eval(shareRenew,4,lease,r.key,seat,ready,r.owner,workerId):await db.eval(renewScript,2,lease,r.key,r.owner);
  if(!renewed){close(r);return;}
  const members=r.channel.members,users=[...members.values()].filter(m=>m.user.bot===false).map(m=>m.id);
  if(!users.length){close(r);return;}
  // Batch notices for arrivals, keeping one active disclosure and no history.
  for(const id of r.notified)if(!members.has(id))r.notified.delete(id);
  if(users.some(id=>!r.notified.has(id))&&!r.refresh&&now-r.announcedAt>4000){
   r.refresh=true;
   void disclose(r).catch(()=>close(r)).finally(()=>{r.refresh=false;});
  }
  const live=[...viewers];
  const values=await db.mget(...users.map(id=>prefix+'pref:'+id),...live.map(id=>prefix+'test:'+id),prefix+'speakers');
  const grants=JSON.parse(values.pop()||'null');
  const tests=new Set(live.filter((id,i)=>values[users.length+i]===cid));
  if(room!==r)return;
  const prefs=new Map(users.map((id,i)=>[id,JSON.parse(values[i]||'null')]));
  for(const id of viewers){
   const p=prefs.get(id);
   if(p&&!['en','es','ru','ko'].includes(p.lang))p.lang='en';
  }
  const verified=grants?.role===speakerRole&&Number.isFinite(grants.until)&&grants.until>Date.now();
  r.jobs=plan(members,prefs,viewers,tests,grants,cid);
  for(const [key,j] of r.jobs)if(!r.notified.has(j.speaker.id))r.jobs.delete(key);
  r.byId.clear();r.valid=verified?Math.min(now+2200,grants.until):0;
  for(const [key,s] of r.streams)if(!r.jobs.has(key)||s.closed||s.spoken!==r.jobs.get(key)?.spoken){s.stop();r.streams.delete(key);}
  for(const [key,s] of r.draining)if(!r.jobs.has(key)||s.closed||s.spoken!==r.jobs.get(key)?.spoken){s.stop();r.draining.delete(key);}
  for(const [key,l] of r.lines)if(!r.jobs.has(key)||l.at<now-6500)r.lines.delete(key);
  for(const j of r.jobs.values()){
   const id=j.speaker.id;
   if(!r.byId.has(id))r.byId.set(id,[]);
   r.byId.get(id).push(j);
  }
  for(const [id,input] of r.inputs)if(!r.byId.has(id)){r.inputs.delete(id);input.destroy();}
  // Arm Discord before the first packet. NodeLink creates its stream on speaker start.
  for(const id of r.byId.keys())if(!r.shared||r.voice.receiver.speaking.users.has(id))subscribe(r,id);
  const pipe=db.pipeline();
  for(const id of viewers){
   if(!members.has(id)||!prefs.get(id))continue;
   const targets=[...r.jobs.values()].filter(j=>j.targets.has(id));
   const count=targets.length;
   const other=[...members.values()].filter(m=>!m.user.bot&&m.id!==id);
   const own=id+'/'+prefs.get(id).lang;
   const testing=tests.has(id)&&grants?.channels?.[id]===cid,me=guild.members.me.voice;
   const received=key=>now-(r.streams.get(key)?.lastAudio||0)<5000;
   const note=!verified?'Waiting for speaker role check':me.serverDeaf||me.selfDeaf?'Caption bot deafened in Discord':
    r.warnUntil>now?r.warning:testing?
     (members.get(id)?.voice?.mute?'Unmute your Discord microphone':
      r.lines.has(own)?'Test caption received':received(own)?'Voice detected · Processing locally':'Test active · No audio yet'):
    targets.some(j=>r.lines.has(j.key))?'Captions received':
    targets.some(j=>received(j.key))?'Audio received · Processing locally':
    count?count+' eligible · Waiting for speech':
    !other.some(m=>grants.channels?.[m.id]===cid)?'Waiting for a designated speaker':
    other.some(m=>grants.channels?.[m.id]===cid&&!r.notified.has(m.id))?'Updating channel notice':'Designated speakers excluded';
   const text=['# '+clean(r.channel.name).slice(0,27)+'   /   '+prefs.get(id).lang.toUpperCase()+'   /   '+note,...frame(r.jobs,r.lines,id,now)].join('\n');
   pipe.publish(prefix+'live',JSON.stringify({id,channel:cid,time:now,text,note}));
  }
  await pipe.exec();
 }
 // Publish through the ordinary role and channel checks, without waiting
 // for the next 400 ms poll. Coalesce completions and never overlap ticks.
 let timer,urgent=false;
 function wake(){
  if(urgent)return;
  urgent=true;
  if(timer){
   clearTimeout(timer);
   timer=setTimeout(loop,20);timer.unref();
  }
 }
 async function loop(){
  timer=null;urgent=false;
  try{await tick();}catch{if(room)close(room);retry=Date.now()+5000;console.warn('[misfit] Paused worker',workerId);}
  timer=setTimeout(loop,urgent?20:room?400:1700);timer.unref();
 }
 void loop();
 return {playerFor:(cid)=>room?.channel.id===cid?room.player:null,holds:()=>!!room?.player};
}
