export function rank(roles,member){
 if(!roles.length)return 0;
 const index=roles.findIndex(id=>member.roles.cache.has(id));
 return index<0?Infinity:index;
}
export function plan(members,prefs,listeners,tests=new Set()){
 const jobs=new Map();
 for(const speaker of members.values()){
  const excluded=prefs.get(speaker.id)?.speak===false;
  const hint=prefs.get(speaker.id)?.spoken;
  const spoken=['en','ko','ru','es'].includes(hint)?hint:'auto';
  if(speaker.user.bot!==false||(excluded&&!tests.has(speaker.id)))continue;
  for(const id of listeners){
   const p=prefs.get(id);
   if(!members.has(id)||!p)continue;
   const self=id===speaker.id;
   if(self?!tests.has(id):excluded)continue;
   const priority=self?-1:rank(p.roles,speaker);
   if(!Number.isFinite(priority))continue;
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
