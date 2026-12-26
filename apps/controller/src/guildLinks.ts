/** One message with the guild's links, the alliance's Discord servers and how long hosting is paid for. It is edited when any of that changes. */
import {AttachmentBuilder,MessageFlags,type Client} from 'discord.js';
import {readFile} from 'node:fs/promises';
import {many,settleHosting} from '@bom/db';
import {redis} from '@bom/redis';
import {centralDate,hostingBar,hostingState,longDate,money,nextMonth,publicName,type HostingState} from '@bom/shared';

const CHANNEL=process.env.GUILD_LINKS_CHANNEL_ID||'1580647270033137704';
const LOGO='bom-logo.png';
export const GUILD_LINKS=[
  {label:'Website',url:'https://bandofmisfits.org',about:'Who we are, and how to join'},
  {label:'Dashboard',url:'https://dashboard.bandofmisfits.org',about:'Port battles, events, guides and guild tools for members'},
  {label:'WoSB Wiki',url:'https://wosbwiki.org',about:'Ships, weapons, ports and crafting'},
];
const DONATE={label:'Donate to Support Guild Hosting/Services',url:process.env.PUBLIC_DONATE_URL?.trim()||'https://paypal.me/litefootz',emoji:{name:'💛'}};
export type LinksData={allies:{tag:string;name:string|null;invite:string;emoji:string}[];hosting:HostingState|null;donors:{name:string;total:number}[]};
const EMPTY:LinksData={allies:[],hosting:null,donors:[]};
const text=(content:string)=>({type:10,content}),line={type:14,divider:true,spacing:1};
const button=(l:{label:string;url:string;emoji?:object})=>({type:2,style:5,label:l.label.slice(0,80),url:l.url,...(l.emoji?{emoji:l.emoji}:{})});
const days=(n:number)=>`${n} day${n===1?'':'s'}`;
// Discord allows 40 parts in one message. Fifteen buttons fit; a longer list becomes links in the text.
const BUTTONS=15;
function allies(list:LinksData['allies']){
  if(!list.length)return [];
  const named=list.map(a=>({...a,label:a.name?`[${a.tag}] ${a.name}`:a.tag})),rows=[];
  if(list.length>BUTTONS)return [line,text('### Alliance Guild Discords\n'+named.map(a=>`[${a.label.replace(/[\[\]]/g,'')}](${a.invite})`).join('\n').slice(0,1200))];
  for(let i=0;i<named.length;i+=5)rows.push({type:1,components:named.slice(i,i+5).map(a=>{const e=/^<(a?):(\w+):(\d+)>$/.exec(a.emoji);return button({label:a.label,url:a.invite,...(e?{emoji:{name:e[2],id:e[3],animated:Boolean(e[1])}}:{})});})});
  return [line,text('### Alliance Guild Discords\nThe servers of our allies'),...rows];
}
function donorList(donors:LinksData['donors']){
  const lines:string[]=[];let size=0;
  for(const [i,d] of donors.entries()){const row=`${i+1}. **${d.name}** · ${money(d.total)}`;if(size+row.length>1100||i>=40){lines.push(`And ${donors.length-i} more. Thank you!`);break;}lines.push(row);size+=row.length+1;}
  return lines.join('\n');
}
/** A Components V2 panel. `plain` writes the donor list out, for when Discord does not take the fold-out. */
export function guildLinksMessage(data:LinksData=EMPTY,plain=false){
  const h=data.hosting,total=data.donors.reduce((n,d)=>n+d.total,0),names=donorList(data.donors),title='Donors and lifetime totals';
  return {flags:MessageFlags.IsComponentsV2 as const,allowedMentions:{parse:[]},components:[{type:17,accent_color:0xd9a441,components:[
    {type:9,components:[text('# Band of Misfits\nEverything we run, in one place.')],accessory:{type:11,media:{url:`attachment://${LOGO}`},description:'Band of Misfits logo'}},
    line,
    ...GUILD_LINKS.map(l=>({type:9,components:[text(`### ${l.label}\n${l.about}`)],accessory:button(l)})),
    ...allies(data.allies),
    line,
    text('### Donate\nHelps pay for the bot, the dashboard and the wiki'+(h?`\n\n**${days(h.days)} of hosting left**\n${hostingBar(h.days)}\n-# Paid until ${longDate(h.coveredUntil)} · ${money(h.balance)} on hand · ${money(h.cost)} per month`:'')),
    {type:1,components:[button(DONATE)]},
    ...(!names?[]:plain?[text(`**${title}**\n${names}`)]:[{type:24,items:[{label:title,description:`${data.donors.length} donor${data.donors.length===1?'':'s'} · ${money(total)} in total`,expanded:false,components:[text(names)]}]}]),
  ]}]};
}
export async function linksData(guildId:string):Promise<LinksData>{
  const [invites,s,donors]=await Promise.all([
    many<any>(`SELECT p.tag,p.invite_name,p.invite_code,COALESCE((SELECT g->>'emoji' FROM pb_discord_settings d,jsonb_array_elements(CASE WHEN jsonb_typeof(d.guild_catalog)='array' THEN d.guild_catalog ELSE '[]'::jsonb END) g WHERE d.guild_id=p.guild_id AND upper(g->>'tag')=upper(p.tag) LIMIT 1),'') emoji FROM alliance_guild_profiles p WHERE p.guild_id=$1 AND p.invite_code IS NOT NULL ORDER BY p.tag`,[guildId]),
    settleHosting(guildId,centralDate(),nextMonth),
    many<any>(`SELECT donor_name,shown_name,user_id,amount::float amount FROM donations WHERE guild_id=$1 AND status='COUNTED' AND currency='USD' ORDER BY donated_at`,[guildId]),
  ]);
  const totals=new Map<string,{name:string;total:number}>();
  for(const d of donors){
    const name=d.user_id?`<@${d.user_id}>`:clean(d.shown_name||publicName(d.donor_name)),key=name.toLowerCase(),t=totals.get(key)??{name,total:0};
    t.total=Math.round((t.total+d.amount)*100)/100;totals.set(key,t);
  }
  return {allies:invites.map(i=>({tag:i.tag,name:i.invite_name,invite:`https://discord.gg/${i.invite_code}`,emoji:i.emoji})),hosting:hostingState(s.paid_until,s.cost,s.balance,new Date(),s.manual_until),donors:[...totals.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name))};
}
/** Names are written by other people, so they must not format the message or ping. */
const clean=(name:string)=>name.replace(/[\\*_~`|<>\[\]()#@]/g,'').trim()||'Anonymous';
const plainJson=(x:any)=>x?.toJSON?.()??x;
/** The texts and buttons that a reader sees, without the details that Discord adds. */
function shown(components:any):string{
  const out:any[]=[],walk=(x:any)=>{if(Array.isArray(x))return x.forEach(walk);const c=plainJson(x);if(!c||typeof c!=='object')return;if(c.type===10)out.push(c.content);if(c.type===2)out.push([c.label,c.url,c.emoji?.id??c.emoji?.name??'']);for(const i of c.items??[]){out.push([i.label,i.description??'']);walk(i.components??[]);}walk(c.components??[]);if(c.accessory)walk(c.accessory);};
  walk(components);return JSON.stringify(out);
}
let noFold=false;
export async function syncGuildLinks(client:Client,store:{get(k:string):Promise<string|null>;set(k:string,v:string):Promise<unknown>}=redis as any,data:LinksData=EMPTY){
  const channel:any=await client.channels.fetch(CHANNEL);if(!channel?.isTextBased?.())throw new Error('The links channel cannot hold messages');
  const key=`guild-links:${CHANNEL}`,saved=await store.get(key);
  const gone=(e:any)=>{if(Number(e.code)!==10008)throw e;return null;};
  let message:any=saved?await channel.messages.fetch({message:saved,force:true}).catch(gone):null;
  // The remembered message can be lost with the cache. Look for it before posting a second one.
  message??=(await channel.messages.fetch({limit:100})).find((m:any)=>m.author?.id===client.user?.id&&shown(m.components).includes(GUILD_LINKS[0]!.url))??null;
  const put=async(next:ReturnType<typeof guildLinksMessage>)=>{
    if(message&&shown(message.components)===shown(next.components)&&!message.embeds?.length)return;
    const body={...next,files:[new AttachmentBuilder(await readFile(new URL('../assets/'+LOGO,import.meta.url)),{name:LOGO})]},old=message;
    // An older message with an embed becomes a panel. If Discord does not take that, a new one replaces it.
    message=old?await old.edit({...body,content:null,embeds:[],attachments:[]}).catch((e:any)=>{if(old.flags?.has?.(MessageFlags.IsComponentsV2)){message=old;throw e;}return null;}):null;
    if(!message){message=await channel.send(body);if(old)await old.delete().catch(()=>{});}
  };
  const before=message;
  try{await put(guildLinksMessage(data,noFold));}
  catch(e:any){if(noFold||!data.donors.length||![50035,50006].includes(Number(e.code)))throw e;noFold=true;message=before;await put(guildLinksMessage(data,true));}
  if(message.id!==saved)await store.set(key,message.id);
  return message;
}
let running:Promise<unknown>=Promise.resolve(),last='',at=0;
/** Brings the panel up to date. Without a change, Discord is only asked once an hour. */
export function refreshGuildLinks(client:Client,guildId:string){
  return running=running.then(async()=>{
    const data=await linksData(guildId),now=JSON.stringify(data);if(now===last&&Date.now()-at<3_600_000)return;
    await syncGuildLinks(client,redis as any,data);last=now;at=Date.now();
  }).catch((e:any)=>console.warn('[links] The links message could not be updated:',e.message??e));
}
export function installGuildLinks(client:Client,guildId:string){
  client.once('clientReady',()=>{void refreshGuildLinks(client,guildId);setInterval(()=>void refreshGuildLinks(client,guildId),2*60_000).unref();});
}
