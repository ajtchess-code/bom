// Discord message context command. No reaction events or external translation API.
import {savePreference} from './core.mjs';
import {labels} from './languages.mjs';
const names=new Map(Object.entries({en:labels.en,...labels}));
export const reserveText=`
local n=tonumber(ARGV[1])
if tonumber(redis.call('get',KEYS[1]) or '0')+n>1800000 then return 0 end
if tonumber(redis.call('get',KEYS[2]) or '0')+n>30000 then return 0 end
redis.call('incrby',KEYS[1],n)
redis.call('expire',KEYS[1],2764800)
redis.call('incrby',KEYS[2],n)
redis.call('expire',KEYS[2],120)
return 1`;

export function textEnabled(env){
 return /^(1|true|yes|on)$/i.test(env.MISFIT_TEXT_ENABLED?.trim()||'1');
}

const menuId='misfit:lang:';
function languageMenu(messageId,current){
 return [{type:1,components:[{type:3,custom_id:menuId+messageId,placeholder:'Translate into…',
  options:[...names].map(([value,label])=>({label,value,default:value===current}))}]}];
}
// Picking a language on the private reply saves it and translates the same message again.
export async function chooseLanguage(i,db,env=process.env,request=fetch){
 const lang=i.values?.[0],id=i.customId.slice(menuId.length);
 if(!i.guildId||i.guildId!==env.DISCORD_GUILD_ID||!names.has(lang)||!/^\d+$/.test(id))return;
 try{await savePreference(db,'misfit:'+i.guildId+':pref:'+i.user.id,{lang});}
 catch{return i.editReply({content:'Could not save your language. Please try again.',allowedMentions:{parse:[]}});}
 const targetMessage=await i.channel?.messages?.fetch(id).catch(()=>null);
 return translateMessage(i,db,env,request,targetMessage);
}

export async function translateMessage(i,db,env=process.env,request=fetch,again){
 const blocked=new Set((env.MISFIT_TEXT_BLOCKED_CHANNEL_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
 const channel=i.channel;
 const thread=channel?.isThread?.()===true;
 const tell=(content,components=[])=>i.editReply({content,components,allowedMentions:{parse:[]}});
 if(!textEnabled(env)||!i.guildId||i.guildId!==env.DISCORD_GUILD_ID||!channel?.isTextBased?.()||
    blocked.has(i.channelId)||(thread&&(!channel.parentId||blocked.has(channel.parentId)||channel.archived||channel.locked)))
  return tell('Translate is unavailable in this channel.');
 if(!env.MISFIT_LOCAL_TOKEN||!env.REDIS_URL)return tell('Local translation is offline.');
 const m=again===undefined?i.targetMessage:again;
 if(!m||m.channelId!==i.channelId||m.author?.bot!==false||m.webhookId||m.system||!m.content?.trim())
  return tell('Choose a text message written by a player.');
 const permissions=['ViewChannel','ReadMessageHistory',thread?'SendMessagesInThreads':'SendMessages'];
 if(!i.memberPermissions?.has(permissions)||!i.appPermissions?.has(permissions))
  return tell('You and Misfit need permission to read and reply here.');
 const source=m.content.trim(),revision=m.editedTimestamp||0;
 const prefix='misfit:'+i.guildId+':',text=prefix+'text:';
 let lock;
 try{
  const saved=JSON.parse(await db.get(prefix+'pref:'+i.user.id)||'{}').lang;
  // Until someone chooses, follow the language of their Discord app.
  const locale=String(i.locale||'').slice(0,2),lang=names.has(saved)?saved:names.has(locale)?locale:'en';
  const menu=languageMenu(m.id,lang);
  // Switching language is limited by the duplicate check below instead.
  if(!await db.set(text+'cool:'+i.user.id,'1','EX',5,'NX')&&again===undefined)return tell('Wait five seconds and try again.');
  const key=text+'reply:'+m.id+':'+revision+':'+lang;
  if(!await db.set(key,'1','EX',30,'NX'))return tell('This translation was already requested. Check the channel.',menu);
  lock=key;
  const now=Date.now();
  if(!await db.eval(reserveText,2,text+'month:'+new Date(now).toISOString().slice(0,7),text+'minute:'+Math.floor(now/60000),source.length))
   return tell('Translation usage limit reached. Try again later.');
  const response=await request('http://127.0.0.1:'+Number(env.MISFIT_LOCAL_PORT)+'/text',{
   method:'POST',headers:{Authorization:'Bearer '+env.MISFIT_LOCAL_TOKEN,'X-Languages':lang,'Content-Type':'text/plain; charset=utf-8'},
   body:source,redirect:'error',signal:AbortSignal.timeout(16000)
  });
  if(!response.ok)throw Error();
  const output=(await response.json())[lang];
  if(!output)return tell('Could not identify or translate this message. Try a longer sentence.',menu);
  const latest=await m.fetch(true);
  if(latest.content.trim()!==source||(latest.editedTimestamp||0)!==revision)return tell('The message changed. Run Translate again.');
  const content='**'+names.get(lang)+'**\n'+output;
  const reply=await latest.reply({content:content.length>2000?content.slice(0,1998).replace(/[\uD800-\uDBFF]$/,'')+'…':content,
   allowedMentions:{parse:[],repliedUser:false},flags:4,failIfNotExists:true});
  setTimeout(()=>reply.delete().catch(()=>{}),600000).unref();
  return tell('Translation posted in this channel in '+names.get(lang)+'. Pick another language to switch. Misfit remembers it.',menu);
 }catch{
  if(lock)await db.del(lock).catch(()=>{});
  return tell('Translation unavailable. Check the local engine in Misfit Companion and try again.');
 }
}
