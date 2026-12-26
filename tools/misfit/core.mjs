import {translated} from './languages.mjs';
export const speakerRole='1585400457042591755';

// The controller already receives GuildMembers updates. Music workers only
// have voice-state events, so their cached role lists can be stale mid-call.
export function speakerSnapshot(guild,now=Date.now()){
 const channels={};
 const role=guild?.roles.cache.get(speakerRole);
 if(role&&guild.available!==false){
  for(const state of guild.voiceStates.cache.values()){
   const member=state.member;
   if(state.channelId&&member?.user?.bot===false&&member.roles.cache.has(speakerRole)){
    channels[state.id]=state.channelId;
   }
  }
 }
 return {role:speakerRole,name:role?.name,until:now+4000,channels};
}

export function publishSpeakers(client,redis,guildId){
 const key='misfit:'+guildId+':speakers';
 let pending;
 function refresh(){
  pending=undefined;
  const guild=client.isReady()?client.guilds.cache.get(guildId):null;
  const value=speakerSnapshot(guild);
  void redis.set(key,JSON.stringify(value),'PX',4000).catch(()=>{});
 }
 const changed=()=>{if(!pending)pending=setTimeout(refresh,50).unref();};
 client.on('guildMemberUpdate',(_old,m)=>{if(m.guild.id===guildId&&m.voice.channelId)changed();});
 client.on('voiceStateUpdate',(_old,state)=>{if(state.guild.id===guildId)changed();});
 client.on('roleDelete',role=>{if(role.id===speakerRole)changed();});
 setInterval(refresh,1500).unref();
 refresh();
}

// Without a choice of their own, someone who reads English is taken to speak it.
// Anyone reading another language may use either, so recognition picks between the two.
export function spokenBy(pref){
 if(['en',...translated,'auto'].includes(pref?.spoken))return pref.spoken;
 return translated.includes(pref?.lang)?'en,'+pref.lang:'en';
}

// Several services save parts of the same record. Change the newest copy only.
export async function savePreference(db,key,change){
 for(let attempt=0;attempt<4;attempt++){
  const prior=await db.get(key);
  const next=JSON.stringify({lang:'en',roles:[],speak:true,...JSON.parse(prior||'{}'),...change});
  if(await db.eval("if (redis.call('get',KEYS[1]) or '')~=ARGV[1] then return 0 end redis.call('set',KEYS[1],ARGV[2]) return 1",1,key,prior||'',next))return;
 }
 throw Error('Settings changed at the same time');
}

export function plan(members,prefs,listeners,tests=new Set(),grants,channelId){
 const jobs=new Map();
 if(!channelId||grants?.role!==speakerRole||!Number.isFinite(grants.until)||grants.until<=Date.now())return jobs;
 for(const speaker of members.values()){
  if(grants.channels?.[speaker.id]!==channelId)continue;
  const excluded=prefs.get(speaker.id)?.speak===false;
  const spoken=spokenBy(prefs.get(speaker.id));
  if(speaker.user.bot!==false||(excluded&&!tests.has(speaker.id)))continue;
  for(const id of listeners){
   const p=prefs.get(id);
   if(!members.has(id)||!p)continue;
   const self=id===speaker.id;
   if(self?!tests.has(id):excluded)continue;
   const priority=self?-1:0;
   const key=speaker.id+'/'+p.lang;
   if(!jobs.has(key))jobs.set(key,{key,speaker,spoken,lang:p.lang,targets:new Map(),priority});
   const j=jobs.get(key);j.targets.set(id,priority);j.priority=Math.min(j.priority,priority);
  }
 }
 return jobs;
}
export const clean=s=>String(s).replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e]/g,' ').trim();
export function frame(jobs,lines,id,now){
 const visible=[...jobs.values()].filter(j=>j.targets.has(id)&&lines.get(j.key)?.at>now-6500)
 .sort((a,b)=>a.targets.get(id)-b.targets.get(id)||lines.get(b.key).at-lines.get(a.key).at)
 .slice(0,4);
 // Reserve a row for each speaker. Spend spare rows on the start of longer
 // orders, without cutting away an initial negation.
 const rows=[];
 for(const [index,j] of visible.entries()){
  const name=clean(j.speaker.displayName).slice(0,19)+'   ·   ';
  let words=Array.from(clean(lines.get(j.key).text));
  let prefix=name;
  do{
   const last=rows.length===4-visible.length+index;
   let n=0,width=prefix.length;
   for(const c of words){width+=c.codePointAt(0)>0x2ff?2:1;if(width>54)break;n++;}
   if(n<words.length&&!last){
    const space=words.lastIndexOf(' ',n);
    if(space>n/2)n=space;
   }
   const part=words.splice(0,n).join('').trim();
   rows.push(prefix+part+(last&&words.length?'…':''));
   prefix='    ';
   if(last)break;
  }while(words.length);
 }
 return rows;
}
// No configured restriction means follow active listeners in any ordinary guild voice room.
export function rooms(guild,ids,allow){
 const map=new Map();
 for(const id of ids){
  const c=guild.voiceStates.cache.get(id)?.channel;
  if(!c||c.members?.get?.(id)?.user?.bot||c.type!==2||(allow?.size&&!allow.has(c.id))||!c.members.has(id))continue;
  if(!map.has(c.id))map.set(c.id,new Set());
  map.get(c.id).add(id);
 }
 return map;
}
export const claimScript=`
if redis.call('exists',KEYS[1],KEYS[2],KEYS[3])>0 then return 0 end
redis.call('set',KEYS[1],ARGV[1],'EX',15)
redis.call('set',KEYS[2],ARGV[1],'EX',15)
return 1`;
export const renewScript=`
if redis.call('get',KEYS[1])~=ARGV[1] or redis.call('get',KEYS[2])~=ARGV[1] then return 0 end
redis.call('expire',KEYS[1],15)
redis.call('expire',KEYS[2],15)
return 1`;
export const releaseScript=`
for _,key in ipairs(KEYS) do if redis.call('get',key)==ARGV[1] then redis.call('del',key) end end
return 1`;

// In shared mode the channel and seat belong to captions. The worker lease
// belongs to the music room while a track is active, otherwise to captions.
export const shareClaim=`
local room=redis.call('get',KEYS[5])
if room then
 local assigned=redis.call('get','music:room:'..room..':worker')
 if assigned and assigned~='8' and assigned~=ARGV[3] and redis.call('get','music:worker:'..assigned..':lease')==room then return 0 end
end
local lease=redis.call('get',KEYS[1])
if redis.call('exists',KEYS[2],KEYS[3],KEYS[4])>0 then return 0 end
if ARGV[2]~='' then
 if lease~=ARGV[2] then return 0 end
elseif lease then return 0
else redis.call('set',KEYS[1],ARGV[1],'EX',35) end
redis.call('set',KEYS[2],ARGV[1],'EX',35)
redis.call('set',KEYS[3],ARGV[1],'EX',35)
return 1`;
export const shareRenew=`
if redis.call('get',KEYS[2])~=ARGV[1] or redis.call('get',KEYS[3])~=ARGV[1] then return 0 end
local lease=redis.call('get',KEYS[1])
if not lease or lease==ARGV[1] then redis.call('set',KEYS[1],ARGV[1],'EX',15)
elseif redis.call('get','music:room:'..lease..':worker')~=ARGV[2] then return 0 end
redis.call('expire',KEYS[2],15)
redis.call('expire',KEYS[3],15)
redis.call('set',KEYS[4],ARGV[1],'EX',15)
return 1`;
export const shareEnd=`
if redis.call('get',KEYS[3])~=ARGV[1] then return 0 end
if redis.call('get',KEYS[4])==ARGV[1] then redis.call('del',KEYS[4]) end
local lease=redis.call('get',KEYS[1])
if not lease or lease==ARGV[1] then return 1 end
return 0`;
