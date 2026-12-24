// Text only. No voice connection, audio provider or transcript cache.
const languages=new Map(Object.entries({en:'English',es:'Español',ko:'한국어',zh:'中文',pt:'Português',de:'Deutsch',fr:'Français',ru:'Русский',ja:'日本語',tr:'Türkçe',uk:'Українська',it:'Italiano'}));
const quiet={parse:[],repliedUser:false};
const normalize=s=>s?.replaceAll('\uFE0F','');
export const reserveText=`
local n=tonumber(ARGV[1])
if tonumber(redis.call('get',KEYS[1]) or '0')+n>1800000 then return 0 end
if tonumber(redis.call('get',KEYS[2]) or '0')+n>30000 then return 0 end
redis.call('incrby',KEYS[1],n)
redis.call('expire',KEYS[1],2764800)
redis.call('incrby',KEYS[2],n)
redis.call('expire',KEYS[2],120)
return 1`;

export function installReactions(client,db,env=process.env,request=fetch){
 const guild=env.DISCORD_GUILD_ID,key=env.MISFIT_AZURE_TRANSLATOR_KEY?.trim();
 const channels=new Set((env.MISFIT_TEXT_CHANNEL_IDS||'').split(',').map(x=>x.trim()).filter(x=>/^\d{16,21}$/.test(x)));
 const emoji=env.MISFIT_TEXT_EMOJI?.trim()||'🌐';
 if(!guild||!env.REDIS_URL||!key||!channels.size||env.MISFIT_TEXT_TIER!=='F0')return;
 const prefix='misfit:'+guild+':',text=prefix+'text:';
 const headers={'Content-Type':'application/json','Ocp-Apim-Subscription-Key':key};
 const region=env.MISFIT_AZURE_TRANSLATOR_REGION?.trim();
 if(region)headers['Ocp-Apim-Subscription-Region']=region;
 const announce=()=>db.set(text+'emoji',emoji,'EX',150).catch(()=>{});
 void announce();setInterval(announce,60000).unref();
 let active=0,warning=0;
 function warn(){
  if(Date.now()<warning)return;
  warning=Date.now()+60000;
  console.warn('[misfit] Check text translation permissions, F0 quota, region and connectivity.');
 }
 async function post(m,content,delay){
  const reply=await m.reply({content,allowedMentions:quiet,flags:4,failIfNotExists:true});
  setTimeout(()=>reply.delete().catch(()=>{}),delay).unref();
 }
 async function notice(m,s){
  if(await db.set(text+'notice:'+m.channelId,'1','EX',30,'NX'))await post(m,s,20000);
 }
 async function handle(reaction,user){
  const original=reaction.message;
  if(original.guildId!==guild||!channels.has(original.channelId)||original.channel.type!==0||
     reaction.emoji.id||normalize(reaction.emoji.name)!==normalize(emoji)||user.bot||user.id===client.user.id)return;
  const actor=user.partial?await user.fetch():user;
  if(actor.bot!==false)return;
  const permissions=original.channel.permissionsFor(client.user);
  if(!permissions?.has(['ViewChannel','ReadMessageHistory','SendMessages','ManageMessages'])){warn();return;}
  try{
   if(active>=4||!await db.set(text+'cool:'+actor.id,'1','EX',5,'NX'))return;
   const m=original.partial?await original.fetch():original;
   if(m.author?.bot!==false||m.webhookId||m.system||!m.content?.trim())return;
   const pref=JSON.parse(await db.get(prefix+'pref:'+actor.id)||'{}');
   const lang=pref.lang;
   if(!languages.has(lang))return await notice(m,'Choose a language and save settings in Dashboard → Misfit Companion first.');
   const source=m.content.trim();
   if(source.length>4000)return await notice(m,'Please split this message into shorter sections for translation.');
   const lock=text+'reply:'+m.id+':'+(m.editedTimestamp||0)+':'+lang;
   if(active>=4||!await db.set(lock,'1','EX',30,'NX'))return;
   if(active>=4)return;
   active++;
   try{
    const now=Date.now();
    const allowed=await db.eval(reserveText,2,text+'month:'+new Date(now).toISOString().slice(0,7),text+'minute:'+Math.floor(now/60000),source.length);
    if(!allowed)return await notice(m,'Free translation limit reached. Please try again later.');
    const target=lang==='zh'?'zh-Hans':lang;
    const response=await request('https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to='+target,{
     method:'POST',headers,body:JSON.stringify([{Text:source}]),redirect:'error',signal:AbortSignal.timeout(10000)
    });
    if(!response.ok)throw Error('Translator unavailable');
    const result=(await response.json())?.[0]?.translations?.[0]?.text;
    if(typeof result!=='string'||!result.trim())throw Error('Empty translation');
    // Discard results if the source disappeared or changed in flight.
    const latest=await m.fetch(true);
    if(latest.content!==m.content||latest.content.trim()!==source||latest.editedTimestamp!==m.editedTimestamp)return;
    const output='**'+emoji+' · '+languages.get(lang)+'**\n'+result.trim();
    await post(latest,output.length>2000?output.slice(0,1998).replace(/[\uD800-\uDBFF]$/,'')+'…':output,600000);
   }catch{
    warn();await notice(m,'Text translation is temporarily unavailable. Please try again later.');
   }finally{active--;}
  }finally{
   // Only the requesting user's reaction, never every reaction on the message.
   await reaction.users.remove(actor.id).catch(warn);
  }
 }
 client.on('messageReactionAdd',(r,u)=>handle(r,u).catch(warn));
}
