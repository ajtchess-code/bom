/** Translates an application channel with the local engine, so nothing is sent to an outside service. */
import type {Lang} from './recruitmentText.js';

const tools=()=>import(new URL('../../../tools/misfit/channel-threads.mjs',import.meta.url).href) as Promise<{translateText:(text:string,lang:string,ask:(part:string,lang:string)=>Promise<string>)=>Promise<string>;chunks:(text:string,limit?:number)=>string[]}>;
async function ask(text:string,lang:string,source?:Lang){
  if(!process.env.MISFIT_LOCAL_TOKEN)throw new Error('Local translation is not set up');
  for(let attempt=0;;attempt++){
    const r=await fetch(`http://127.0.0.1:${Number(process.env.MISFIT_LOCAL_PORT)}/text`,{method:'POST',redirect:'error',body:text,headers:{Authorization:`Bearer ${process.env.MISFIT_LOCAL_TOKEN}`,'X-Languages':lang,...(source?{'X-Source-Language':source}:{}),'Content-Type':'text/plain; charset=utf-8'},signal:AbortSignal.timeout(20_000)}).catch(()=>null);
    if(r?.ok){
      return String((await r.json() as any)[lang]??'');
    }
    if(attempt>=3)throw new Error('Local translation is offline');
    await new Promise(done=>setTimeout(done,1000*2**attempt));
  }
}
/** The text in another language, or null when it could not be translated. */
export async function translated(text:string,lang:Lang,source?:Lang){
  if(!text.trim())return text;
  // A line that the translator cannot handle stays as it was. Without a single translated line, there is no translation.
  let done=0,empty=0;
  try{
    const next=await (await tools()).translateText(text,lang,async(part,target)=>{const out=await ask(part,target,source);out.trim()?done++:empty++;return out;});
    if(empty&&!done)throw new Error('Local translation returned no text');
    return next;
  }catch(e:any){console.warn('[recruitment] not translated:',e.message??e);return null;}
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
 * Returns the new message, or null when it is already in that language,
 * has no words, or could not be translated. The original is only deleted after its translation is there.
 */
export function replaceWithTranslation(message:any,lang:Lang,saved:(original:string,copy:any)=>Promise<void>,source?:Lang):Promise<any>{
  const run=async()=>{
    const text=String(message.content??'');if(!text.trim())return null;
    const next=await translated(text,lang,source);if(!next||same(next,text))return null;
    const {chunks}=await tools();
    const allowedMentions={parse:[],repliedUser:false};
    // A bot reply does not require Manage Webhooks, re-uploading files, or deleting the source.
    const reply=async()=>{
      const parts=chunks(next,1900);
      let posted:any;
      for(const [i,content] of parts.entries()){
        posted=await message.channel.send({content:i?content:`**Translation · ${lang.toUpperCase()}**\n${content}`,
          ...(i?{}:{reply:{messageReference:message.id,failIfNotExists:true}}),allowedMentions});
      }
      await saved(text,posted);
      return posted;
    };
    let copy:any=null;
    try{
      const files=await filesOf(message);
      if(!files)return reply();
      let hook=await hookOf(message.channel);
      const answered=message.reference?.messageId?await message.channel.messages.fetch(message.reference.messageId).catch(()=>null):null;
      const prefix=answered?`-# ↩ [${String(answered.member?.displayName??answered.author.username).replace(/[[\]()]/g,'')}](${answered.url})\n`:'';
      const parts=chunks(prefix+next);
      for(const [i,content] of parts.entries()){
        const body={content,username:nameFor(message.member,message.author),avatarURL:message.member?.displayAvatarURL?.({extension:'png',size:128})??message.author.displayAvatarURL({extension:'png',size:128}),files:i===parts.length-1?files:[],allowedMentions:{parse:[]}};
        try{copy=await hook.send(body);}
        catch(e:any){
          if(Number(e.code)!==10015)throw e;
          hooks.delete(message.channel.id);
          hook=await hookOf(message.channel);
          copy=await hook.send(body);
        }
      }
    }catch(e:any){
      if(copy||!message.channel.send)throw e;
      console.warn('[recruitment] Using an in-channel translation reply',message.channelId,e.code);
      return reply();
    }
    // Keep the source if the audit write failed.
    await saved(text,copy);
    await message.delete().catch((e:any)=>{if(Number(e.code)!==10008)console.warn('[recruitment] original message could not be deleted',e.message??e);});
    return copy;
  };
  // One at a time in each channel, so that messages keep their order.
  const before=lines.get(message.channelId)??Promise.resolve(),mine=before.then(run,run).catch((e:any)=>{console.warn('[recruitment] message left as it was:',e.message??e);return null;});
  lines.set(message.channelId,mine);void mine.finally(()=>{if(lines.get(message.channelId)===mine)lines.delete(message.channelId);});
  return mine;
}
