/** One message with the guild's links. It is posted once, and edited when the text below changes. */
import {ActionRowBuilder,AttachmentBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,type Client} from 'discord.js';
import {readFile} from 'node:fs/promises';
import {redis} from '@bom/redis';

const CHANNEL=process.env.GUILD_LINKS_CHANNEL_ID||'1580647270033137704';
const LOGO='bom-logo.png';
export const GUILD_LINKS=[
  [['🌐','Website','https://bandofmisfits.org'],['📊','Dashboard','https://dashboard.bandofmisfits.org'],['📖','WoSB Wiki','https://wosbwiki.org']],
  [['💛','Donate to Support Guild Hosting/Services',process.env.PUBLIC_DONATE_URL?.trim()||'https://paypal.me/litefootz']],
] as const;
export function guildLinksMessage(){
  const embed=new EmbedBuilder().setColor(0xd9a441).setTitle('Band of Misfits').setThumbnail(`attachment://${LOGO}`)
    .setDescription('Everything we run, in one place.\n\n🌐 **Website**\nWho we are, and how to join\n\n📊 **Dashboard**\nPort battles, events, guides and guild tools for members\n\n📖 **WoSB Wiki**\nShips, weapons, ports and crafting\n\n💛 **Donate**\nHelps pay for the bot, the dashboard and the wiki');
  const components=GUILD_LINKS.map(row=>new ActionRowBuilder<ButtonBuilder>().addComponents(...row.map(([emoji,label,url])=>new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji(emoji).setLabel(label).setURL(url))));
  return {embeds:[embed],components};
}
/** What a reader sees, without the details that Discord adds. */
const shown=(m:any)=>JSON.stringify([m.embeds?.[0]?.title,m.embeds?.[0]?.description,m.embeds?.[0]?.color,Boolean(m.embeds?.[0]?.thumbnail),
  (m.components??[]).map((r:any)=>(r.components??[]).map((c:any)=>[c.label,c.url,c.emoji?.name]))]);
const plain=(x:any)=>x?.toJSON?.()??x;
export async function syncGuildLinks(client:Client,store:{get(k:string):Promise<string|null>;set(k:string,v:string):Promise<unknown>}=redis as any){
  const channel:any=await client.channels.fetch(CHANNEL);if(!channel?.isTextBased?.())throw new Error('The links channel cannot hold messages');
  const key=`guild-links:${CHANNEL}`,saved=await store.get(key);
  const gone=(e:any)=>{if(Number(e.code)!==10008)throw e;return null;};
  let message:any=saved?await channel.messages.fetch({message:saved,force:true}).catch(gone):null;
  // The remembered message can be lost with the cache. Look for it before posting a second one.
  message??=(await channel.messages.fetch({limit:100})).find((m:any)=>m.author?.id===client.user?.id&&JSON.stringify((m.components??[]).map(plain)).includes(GUILD_LINKS[0][0][2]))??null;
  const next=guildLinksMessage(),want=shown({embeds:next.embeds.map(plain),components:next.components.map(plain)});
  if(!message||shown({embeds:message.embeds.map(plain),components:message.components.map(plain)})!==want){
    const body={...next,files:[new AttachmentBuilder(await readFile(new URL('../assets/'+LOGO,import.meta.url)),{name:LOGO})]};
    message=message?await message.edit({...body,attachments:[]}):await channel.send(body);
  }
  if(message.id!==saved)await store.set(key,message.id);
  return message;
}
export function installGuildLinks(client:Client){
  client.once('clientReady',()=>void syncGuildLinks(client).catch(e=>console.warn('[links] The links message could not be updated:',e.message??e)));
}
