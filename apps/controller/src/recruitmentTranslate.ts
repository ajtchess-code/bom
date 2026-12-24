/** Translates an application channel with the local engine, so nothing is sent to an outside service. */
import type {Lang} from './recruitmentText.js';

const tools=()=>import(new URL('../../../tools/misfit/channel-threads.mjs',import.meta.url).href) as Promise<{translateText:(text:string,lang:string,ask:(part:string,lang:string)=>Promise<string>)=>Promise<string>;chunks:(text:string,limit?:number)=>string[]}>;
async function ask(text:string,lang:string){
  if(!process.env.MISFIT_LOCAL_TOKEN)throw new Error('Local translation is not set up');
  for(let attempt=0;;attempt++){
    const r=await fetch(`http://127.0.0.1:${Number(process.env.MISFIT_LOCAL_PORT)}/text`,{method:'POST',redirect:'error',body:text,headers:{Authorization:`Bearer ${process.env.MISFIT_LOCAL_TOKEN}`,'X-Languages':lang,'Content-Type':'text/plain; charset=utf-8'},signal:AbortSignal.timeout(20_000)}).catch(()=>null);
    if(r?.ok)return String((await r.json() as any)[lang]??'');
    if(attempt>=3)throw new Error('Local translation is offline');
    await new Promise(done=>setTimeout(done,1000*2**attempt));
  }
}
/** The text in another language, or null when it could not be translated. */
export async function translated(text:string,lang:Lang){
  if(!text.trim())return text;
  try{return await (await tools()).translateText(text,lang,ask);}catch(e:any){console.warn('[recruitment] not translated:',e.message??e);return null;}
}

const hooks=new Map<string,any>();
async function hookOf(channel:any){
  const known=hooks.get(channel.id);if(known)return known;
  const mine=[...(await channel.fetchWebhooks()).values()].find((w:any)=>w.token&&w.owner?.id===channel.client.user.id)??await channel.createWebhook({name:'BOM applications',reason:'Translated messages in an application'});
  hooks.set(channel.id,mine);if(hooks.size>300)hooks.delete(hooks.keys().next().value!);return mine;
}
const MOST=9.5*1024*1024;
async function filesOf(message:any){
  const all=[...message.attachments.values()];
  if(all.reduce((n:number,a:any)=>n+a.size,0)>MOST)return null;
  return Promise.all(all.map(async(a:any)=>{const r=await fetch(a.url,{signal:AbortSignal.timeout(20_000)});if(!r.ok)throw new Error('An attachment could not be read');return {attachment:Buffer.from(await r.arrayBuffer()),name:a.name};}));
}
const same=(a:string,b:string)=>a.replace(/\s+/g,' ').trim().toLowerCase()===b.replace(/\s+/g,' ').trim().toLowerCase();
/** Discord refuses these words in the name of a webhook. */
const nameFor=(member:any,user:any)=>(String(member?.displayName??user.globalName??user.username).replace(/discord/gi,'d1scord').replace(/clyde/gi,'c1yde').trim()||'Member').slice(0,80);

const lines=new Map<string,Promise<any>>();
/**
 * Puts a translation in the place of a message, under the name and picture of its writer.
 * Returns the new message, or null when the message was left alone: it is already in that language,
 * has no words, or could not be translated. The original is only deleted after its translation is there.
 */
export function replaceWithTranslation(message:any,lang:Lang,saved:(original:string,copy:any)=>Promise<void>):Promise<any>{
  const run=async()=>{
    const text=String(message.content??'');if(!text.trim())return null;
    const next=await translated(text,lang);if(!next||same(next,text))return null;
    const files=await filesOf(message);if(!files)return null;
    const hook=await hookOf(message.channel),parts=(await tools()).chunks(next);
    const answered=message.reference?.messageId?await message.channel.messages.fetch(message.reference.messageId).catch(()=>null):null;
    if(answered)parts[0]=`-# ↩ [${String(answered.member?.displayName??answered.author.username).replace(/[[\]()]/g,'')}](${answered.url})\n${parts[0]}`.slice(0,2000);
    let copy:any=null;
    for(const [i,content] of parts.entries()){
      const body={content,username:nameFor(message.member,message.author),avatarURL:message.member?.displayAvatarURL?.({extension:'png',size:128})??message.author.displayAvatarURL({extension:'png',size:128}),files:i===parts.length-1?files:[],allowedMentions:{parse:[]}};
      copy=await hook.send(body).catch(async(e:any)=>{
        // Somebody deleted the webhook. Make a new one, once.
        if(Number(e.code)!==10015)throw e;hooks.delete(message.channel.id);return (await hookOf(message.channel)).send(body);
      });
    }
    await saved(text,copy).catch(e=>console.warn('[recruitment] original text was not saved',e.message??e));
    await message.delete().catch((e:any)=>{if(Number(e.code)!==10008)console.warn('[recruitment] original message could not be deleted',e.message??e);});
    return copy;
  };
  // One at a time in each channel, so that messages keep their order.
  const before=lines.get(message.channelId)??Promise.resolve(),mine=before.then(run,run).catch((e:any)=>{console.warn('[recruitment] message left as it was:',e.message??e);return null;});
  lines.set(message.channelId,mine);void mine.finally(()=>{if(lines.get(message.channelId)===mine)lines.delete(message.channelId);});
  return mine;
}
