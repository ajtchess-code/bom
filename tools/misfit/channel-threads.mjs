// Copies every message in the listed channels into one thread, once per language.
// The local engine translates. Nothing is sent to an outside service.
const defaults='1567263533140287519,1279461757781413988';
export const threadLanguages=[['ko','한국어'],['ru','Русский'],['es','Español'],['zh','中文'],['en','English']];
const threadName='한국어 · Русский · Español · 中文';
const keep=60*86400;

export function threadChannels(env=process.env){
 const list=env.MISFIT_THREAD_CHANNEL_IDS===undefined?defaults:env.MISFIT_THREAD_CHANNEL_IDS;
 return new Set(list.split(',').map(s=>s.trim()).filter(id=>/^\d{15,22}$/.test(id)));
}

// Headings, lists, quotes and bold stay as they were. Only the words change.
const lead=/^(\s*(?:(?:#{1,3}|-#|>{1,3}|[-*+•]|\d{1,3}[.)])\s+)*)/;
const wrap=/^(\*\*\*|\*\*|__|~~|\|\||\*|_)(?=\S)([\s\S]*\S)\1$/;
const marks=/\*\*|__|~~|\|\|/g;
async function line(text,lang,ask){
 const start=text.match(lead)[0],end=text.slice(start.length).match(/\s*$/)[0];
 let body=text.slice(start.length,text.length-end.length),before='',after='';
 for(let m;(m=wrap.exec(body))&&!m[2].includes(m[1]);){before+=m[1];after=m[1]+after;body=m[2];}
 if(!/\p{L}/u.test(body.replace(/https?:\/\/\S+|<[^>\s]+>/g,'')))return text;
 let out='';
 for(const part of pieces(body))out+=await ask(part,lang)||part;
 const count=s=>(s.match(marks)||[]).length;
 // A lost marker would format the rest of the message, so then show plain words.
 if(count(out)!==count(body))out=out.replace(marks,'');
 return start+before+out+after+end;
}
function pieces(text){
 const out=[];
 while(text.length>900){
  const cut=Math.max(text.lastIndexOf('. ',900),text.lastIndexOf('。',900),text.lastIndexOf(' ',900));
  const at=cut>300?cut+1:900;out.push(text.slice(0,at));text=text.slice(at);
 }
 return [...out,text];
}
export async function translateText(text,lang,ask){
 const out=[];let code=false;
 for(const row of text.split('\n')){
  const fence=(row.match(/```/g)||[]).length;
  out.push(code||fence?row:await line(row,lang,ask));
  if(fence%2)code=!code;
 }
 return out.join('\n');
}
export function chunks(text,limit=2000){
 const out=[];
 while(text.length>limit){
  let at=text.lastIndexOf('\n',limit);if(at<limit/2)at=text.lastIndexOf(' ',limit);if(at<limit/2)at=limit;
  out.push(text.slice(0,at));text=text.slice(at).replace(/^\n/,'');
 }
 if(text)out.push(text);
 return out;
}

// What a reader sees: the text, and the cards that bots and webhooks attach.
export function source(message){
 const embeds=message.author?.bot||message.webhookId?(message.embeds||[]).map(e=>e.toJSON?.()??e.data??e).filter(e=>!e.type||e.type==='rich'):[];
 return {content:message.content||'',embeds:embeds.map(({title,description,url,color,fields,footer,image,thumbnail})=>({title,description,url,color,
  fields:fields?.map(({name,value,inline})=>({name,value,inline})),footer:footer?.text?{text:footer.text}:undefined,
  image:image?.url?{url:image.url}:undefined,thumbnail:thumbnail?.url?{url:thumbnail.url}:undefined}))};
}
async function copy({content,embeds},lang,ask){
 const t=(s,max)=>s?translateText(s,lang,ask).then(x=>x.length>max?x.slice(0,max-1)+'…':x):undefined;
 const cards=[];
 for(const e of embeds){
  const fields=[];for(const f of e.fields||[])fields.push({...f,name:await t(f.name,256)||'\u200b',value:await t(f.value,1024)||'\u200b'});
  cards.push({...e,title:await t(e.title,256),description:await t(e.description,4096),fields:e.fields?fields:undefined,footer:e.footer?{text:await t(e.footer.text,2048)}:undefined});
 }
 return {content:content?await translateText(content,lang,ask):'',embeds:cards};
}

export function installChannelThreads(client,redis,guildId,{env=process.env,request=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms).unref?.())}={}){
 const channels=threadChannels(env);
 if(!channels.size||!env.MISFIT_LOCAL_TOKEN)return null;
 const queue=new Map();let running;
 const key=(id,lang)=>'misfit:'+guildId+':thread:'+id+':'+lang;
 async function ask(text,lang){
  for(let attempt=0;;attempt++){
   const response=await request('http://127.0.0.1:'+Number(env.MISFIT_LOCAL_PORT)+'/text',{method:'POST',redirect:'error',body:text,
    headers:{Authorization:'Bearer '+env.MISFIT_LOCAL_TOKEN,'X-Languages':lang,'Content-Type':'text/plain; charset=utf-8'},signal:AbortSignal.timeout(20000)}).catch(()=>null);
   if(response?.ok)return (await response.json())[lang]||'';
   // Live voice comes first, and the models take a few minutes to load after a restart.
   if(attempt>=40)throw Error('Local translation is offline');
   await wait(Math.min(15000,1000*2**Math.min(attempt,4)));
  }
 }
 async function openThread(message){
  let thread=message.thread??await client.channels.fetch(message.id,{force:true}).catch(e=>{if(Number(e.code)!==10003)throw e;return null;});
  if(!thread)try{thread=await message.startThread({name:threadName,autoArchiveDuration:1440,reason:'Translated copies of this message'});}
  catch(e){if(Number(e.code)!==160004)throw e;thread=await client.channels.fetch(message.id,{force:true});}
  if(!thread?.isThread?.()||thread.locked)return null;
  if(thread.archived)await thread.setArchived(false);
  return thread;
 }
 async function sync(message){
  const original=source(message),before=JSON.stringify(original);
  let thread;
  for(const [lang,label] of threadLanguages){
   if(queue.has(message.id))return; // Edited meanwhile. Start again with the new text.
   const saved=JSON.parse(await redis.get(key(message.id,lang))||'[]');
   const result=await copy(original,lang,ask);
   // Unchanged text is already in this language, or has nothing to translate.
   const same=JSON.stringify(result)===before;
   if(same&&!saved.length)continue;
   thread??=await openThread(message);if(!thread)return;
   const parts=same?[]:chunks('**'+label+'**'+(result.content?'\n'+result.content:''));
   const ids=[];
   for(const [i,content] of parts.entries()){
    const body={content,embeds:i===parts.length-1?result.embeds.slice(0,10):[],allowedMentions:{parse:[]},flags:result.embeds.length?0:4};
    const old=saved[i]&&await thread.messages.fetch(saved[i]).catch(()=>null);
    ids.push((old?await old.edit({content,embeds:body.embeds,allowedMentions:{parse:[]}}):await thread.send(body)).id);
   }
   for(const id of saved.slice(parts.length))await thread.messages.delete(id).catch(()=>{});
   await redis.set(key(message.id,lang),JSON.stringify(ids),'EX',keep);
  }
 }
 async function drain(){
  while(queue.size){
   const [id,message]=queue.entries().next().value;queue.delete(id);
   try{await sync(message);}
   catch(e){console.warn('[channel threads] Could not translate a message in',message.channelId,'·',e.code||e.message);}
  }
 }
 function add(message){
  if(message.guildId!==guildId||!channels.has(String(message.channelId))||message.system)return;
  // Signup panels and other controls already have their own translated copies.
  if(message.author?.id===client.user?.id&&message.components?.length)return;
  const {content,embeds}=source(message);if(!content.trim()&&!embeds.length)return;
  queue.set(message.id,message);
  while(queue.size>200)queue.delete(queue.keys().next().value);
  running??=drain().finally(()=>{running=undefined;});
 }
 client.on('messageCreate',add);
 client.on('messageUpdate',(old,next)=>{void (async()=>{
  if(!channels.has(String(next.channelId)))return;
  const message=next.partial?await next.fetch():next;
  // Discord also sends an update when it adds a link preview.
  if(!old?.partial&&JSON.stringify(source(old))===JSON.stringify(source(message)))return;
  add(message);
 })().catch(()=>{});});
 client.on('messageDelete',message=>{
  if(!channels.has(String(message.channelId)))return;
  queue.delete(message.id);
  void (async()=>{
   if(!(await Promise.all(threadLanguages.map(([lang])=>redis.get(key(message.id,lang))))).some(Boolean))return;
   const thread=await client.channels.fetch(message.id);
   if(thread?.isThread?.()&&thread.ownerId===client.user?.id)await thread.delete('The original message was deleted');
  })().catch(()=>{});
 });
 console.info('[channel threads] Translating',channels.size,'channels');
 return {add,idle:async()=>{while(running)await running;}};
}
