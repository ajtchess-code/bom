/** One message with the guild's links. It is posted once, and edited when the text below changes. */
import {AttachmentBuilder,MessageFlags,type Client} from 'discord.js';
import {readFile} from 'node:fs/promises';
import {redis} from '@bom/redis';

const CHANNEL=process.env.GUILD_LINKS_CHANNEL_ID||'1580647270033137704';
const LOGO='bom-logo.png';
export const GUILD_LINKS=[
  {emoji:'🌐',label:'Website',url:'https://bandofmisfits.org',about:'Who we are, and how to join'},
  {emoji:'📊',label:'Dashboard',url:'https://dashboard.bandofmisfits.org',about:'Port battles, events, guides and guild tools for members'},
  {emoji:'📖',label:'WoSB Wiki',url:'https://wosbwiki.org',about:'Ships, weapons, ports and crafting'},
];
const DONATE={emoji:'💛',label:'Donate to Support Guild Hosting/Services',url:process.env.PUBLIC_DONATE_URL?.trim()||'https://paypal.me/litefootz'};
const text=(content:string)=>({type:10,content}),line={type:14,divider:true,spacing:1};
const button=(l:{emoji:string;label:string;url:string})=>({type:2,style:5,label:l.label,url:l.url,emoji:{name:l.emoji}});
/** A Components V2 panel: the logo on top, and each link with its button beside it. */
export function guildLinksMessage(){
  return {flags:MessageFlags.IsComponentsV2 as const,allowedMentions:{parse:[]},components:[{type:17,accent_color:0xd9a441,components:[
    {type:9,components:[text('# Band of Misfits\nEverything we run, in one place.')],accessory:{type:11,media:{url:`attachment://${LOGO}`},description:'Band of Misfits logo'}},
    line,
    ...GUILD_LINKS.map(l=>({type:9,components:[text(`### ${l.label}\n${l.about}`)],accessory:button(l)})),
    line,
    text('### Donate\nHelps pay for the bot, the dashboard and the wiki'),
    {type:1,components:[button(DONATE)]},
  ]}]};
}
const plain=(x:any)=>x?.toJSON?.()??x;
/** The texts and buttons that a reader sees, without the details that Discord adds. */
function shown(components:any):string{
  const out:any[]=[],walk=(x:any)=>{if(Array.isArray(x))return x.forEach(walk);const c=plain(x);if(!c||typeof c!=='object')return;if(c.type===10)out.push(c.content);if(c.type===2)out.push([c.label,c.url]);walk(c.components??[]);if(c.accessory)walk(c.accessory);};
  walk(components);return JSON.stringify(out);
}
export async function syncGuildLinks(client:Client,store:{get(k:string):Promise<string|null>;set(k:string,v:string):Promise<unknown>}=redis as any){
  const channel:any=await client.channels.fetch(CHANNEL);if(!channel?.isTextBased?.())throw new Error('The links channel cannot hold messages');
  const key=`guild-links:${CHANNEL}`,saved=await store.get(key);
  const gone=(e:any)=>{if(Number(e.code)!==10008)throw e;return null;};
  let message:any=saved?await channel.messages.fetch({message:saved,force:true}).catch(gone):null;
  // The remembered message can be lost with the cache. Look for it before posting a second one.
  message??=(await channel.messages.fetch({limit:100})).find((m:any)=>m.author?.id===client.user?.id&&shown(m.components).includes(GUILD_LINKS[0]!.url))??null;
  const next=guildLinksMessage();
  if(!message||shown(message.components)!==shown(next.components)||message.embeds?.length){
    const body={...next,files:[new AttachmentBuilder(await readFile(new URL('../assets/'+LOGO,import.meta.url)),{name:LOGO})]},old=message;
    // An older message with an embed becomes a panel. If Discord does not take that, a new one replaces it.
    message=old?await old.edit({...body,content:null,embeds:[],attachments:[]}).catch((e:any)=>{if(old.flags?.has?.(MessageFlags.IsComponentsV2))throw e;return null;}):null;
    if(!message){message=await channel.send(body);if(old)await old.delete().catch(()=>{});}
  }
  if(message.id!==saved)await store.set(key,message.id);
  return message;
}
export function installGuildLinks(client:Client){
  client.once('clientReady',()=>void syncGuildLinks(client).catch(e=>console.warn('[links] The links message could not be updated:',e.message??e)));
}
