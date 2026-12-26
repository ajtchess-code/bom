import {languages,localize,route} from './pb-language.mjs';
import {threadName,refreshThreadName} from './languages.mjs';
export {route};
const cache=new Map(),queue=new Map();
let running=false;
export function mirror(message,payload,key,upsert,redis,artwork){
 if(!message?.id||!key||process.env.PB_LANGUAGE_THREADS!=='1')return message;
 const hash=JSON.stringify(payload);
 const current=cache.get(message.id);
 if(!queue.has(message.id)&&current?.hash===hash&&current.until>Date.now())return message;
 queue.set(message.id,{message,payload,key,upsert,redis,artwork,hash});
 if(!running)void drain();
 return message;
}
async function drain(){
 running=true;
 while(queue.size){
  const [id,task]=queue.entries().next().value;queue.delete(id);
  try{await sync(task);cache.set(id,{hash:task.hash,until:Date.now()+300000});}
  catch(e){console.warn('[PB languages]',id,e.code||e.name);}
  if(cache.size>500)cache.delete(cache.keys().next().value);
 }
 running=false;
}
export async function sync({message,payload,key,upsert,redis,artwork}){
 let thread=message.thread;
 if(!thread){
  try{thread=await message.client.channels.fetch(message.id,{force:true});}
  catch(e){if(Number(e.code)!==10003)throw e;}
 }
 if(!thread){
  try{thread=await message.startThread({name:threadName,autoArchiveDuration:1440,reason:'Translated port battle controls'});}
  catch(e){if(Number(e.code)!==160004)throw e;thread=await message.client.channels.fetch(message.id,{force:true});}
 }
 if(!thread?.isThread()||thread.locked||thread.parentId!==message.channelId)return;
 if(thread.archived)await thread.setArchived(false);
 const bot=message.client.user.id;
 await refreshThreadName(thread,bot);
 for(const lang of languages){
  const mapKey='pb:translation:'+message.id+':'+lang;
  let translated=localize(payload,lang);
  // Discord thread IDs equal the ID of their parent message.
  const body=JSON.stringify(translated),links=new Map();
  if(artwork?.url&&body.includes(artwork.url)){
   const url=await artwork.render(lang).catch(e=>{console.warn('[PB languages] picture',lang,e.message);return null;});
   if(url)links.set(artwork.url,url);
  }
  for(const [url,guild,source] of body.matchAll(/https:\/\/discord.com\/channels\/(\d+)\/\d+\/(\d+)/g)){
   const target=await redis.get('pb:translation:'+source+':'+lang);
   if(target)links.set(url,'https://discord.com/channels/'+guild+'/'+source+'/'+target);
  }
  let s=body;for(const [u,v] of links)s=s.replaceAll(u,v);
  translated=JSON.parse(s);
  const copy=await upsert(thread,await redis.get(mapKey),translated,'translation:'+message.id+':'+lang,bot);
  await redis.set(mapKey,copy.id,'EX',60*86400);
 }
}
