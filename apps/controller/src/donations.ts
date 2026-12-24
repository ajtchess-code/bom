/** Asks the owner in a DM whether a PayPal payment was a donation. Only what the owner accepts is counted and shown. */
import {ActionRowBuilder,MessageFlags,ModalBuilder,TextInputBuilder,TextInputStyle,type Client} from 'discord.js';
import {db,many,oneOrNone} from '@bom/db';
import {money,publicName} from '@bom/shared';
import {refreshGuildLinks} from './guildLinks.js';

const text=(content:string)=>({type:10,content});
const safe=(s:string)=>s.replace(/[\\*_~`|<>\[\]#@]/g,'').trim();
/** The message to the owner. After the decision the buttons are gone. */
export function donationCard(d:any,dashboard:string){
  const name=safe(d.donor_name)||'Unknown',shown=d.shown_name||publicName(d.donor_name),usd=d.currency==='USD',id=d.id;
  const result=d.status==='COUNTED'?`**Counted as a donation.** The links panel shows it as ${d.user_id?`<@${d.user_id}>`:`"${safe(shown)}"`}.`:d.status==='IGNORED'?'**Not counted as a donation.**':'';
  return {flags:MessageFlags.IsComponentsV2 as const,allowedMentions:{parse:[]},components:[{type:17,accent_color:d.status==='COUNTED'?0x43b581:d.status==='IGNORED'?0x747f8d:0xd9a441,components:[
    text(`## ${money(d.amount,d.currency)} from ${name}\nPayPal payment, <t:${Math.floor(new Date(d.donated_at).getTime()/1000)}:f>${d.note?`\n> ${safe(d.note).replace(/\s+/g,' ')}`:''}`),
    ...(usd?[]:[text('This is not in US dollars, so it does not add hosting days yet. Enter the amount in dollars under Donations on the dashboard.')]),
    {type:14,divider:true,spacing:1},
    ...(result?[text(result)]:[text(`Is this a donation to the guild? If you count it, the links panel shows it as "${safe(shown)}".`),
      {type:1,components:[{type:2,style:3,label:'Count It',custom_id:`donate:yes:${id}`},{type:2,style:2,label:'Count, Hide Name',custom_id:`donate:hide:${id}`},{type:2,style:2,label:'Count, Change Name',custom_id:`donate:name:${id}`},{type:2,style:4,label:'Not a Donation',custom_id:`donate:no:${id}`}]}]),
    ...(dashboard?[{type:1,components:[{type:2,style:5,label:'Open Donations',url:`${dashboard}/dashboard/admin/donations`}]}]:[]),
  ]}]};
}
export async function askAboutDonations(client:Client,guildId:string,dashboard:string){
  const s=await oneOrNone<any>('SELECT approver_id FROM hosting_settings WHERE guild_id=$1',[guildId]);if(!s?.approver_id)return;
  for(const d of await many<any>(`SELECT * FROM donations WHERE guild_id=$1 AND status='PENDING' AND asked_at IS NULL ORDER BY donated_at LIMIT 20`,[guildId])){
    try{await (await client.users.fetch(s.approver_id)).send(donationCard(d,dashboard) as any);}
    // 50007: the owner takes no DMs from the bot. The payment still waits on the dashboard.
    catch(e:any){console.warn('[donations] The DM about a payment could not be sent:',e.message??e);if(Number(e.code)!==50007)return;}
    await db.query('UPDATE donations SET asked_at=now() WHERE id=$1',[d.id]);
  }
}
export async function handleDonation(interaction:any,client:Client,guildId:string,dashboard:string):Promise<boolean>{
  const m=/^donate:(yes|hide|name|no|named):([0-9a-f-]{36})$/.exec(String(interaction.customId??''));if(!m)return false;
  const [,action,id]=m as unknown as [string,string,string],s=await oneOrNone<any>('SELECT approver_id FROM hosting_settings WHERE guild_id=$1',[guildId]);
  if(String(s?.approver_id??'')!==String(interaction.user.id)){await interaction.reply({content:'Only the person who receives the donations can decide this.',flags:MessageFlags.Ephemeral});return true;}
  const d=await oneOrNone<any>('SELECT * FROM donations WHERE guild_id=$1 AND id=$2',[guildId,id]);
  if(!d){await interaction.reply({content:'This payment is no longer on record.',flags:MessageFlags.Ephemeral});return true;}
  if(action==='name'&&d.status==='PENDING'){
    await interaction.showModal(new ModalBuilder().setCustomId(`donate:named:${id}`).setTitle('Name on the links panel').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Name').setStyle(TextInputStyle.Short).setMaxLength(60).setRequired(true).setValue((d.shown_name||publicName(d.donor_name)).slice(0,60)))));
    return true;
  }
  await interaction.deferUpdate();
  const name=action==='hide'?'Anonymous':action==='named'?interaction.fields.getTextInputValue('name').trim():null;
  // Decided on the dashboard in the meantime: show that decision.
  const after=d.status==='PENDING'?await oneOrNone<any>(`UPDATE donations SET status=$3,shown_name=COALESCE($4::text,shown_name),user_id=CASE WHEN $4::text IS NULL THEN user_id END,decided_by=$5,decided_at=now() WHERE guild_id=$1 AND id=$2 AND status='PENDING' RETURNING *`,[guildId,id,action==='no'?'IGNORED':'COUNTED',name||null,interaction.user.id]):null;
  await interaction.editReply(donationCard(after??await oneOrNone<any>('SELECT * FROM donations WHERE id=$1',[id])??d,dashboard));
  void refreshGuildLinks(client,guildId);
  return true;
}
export function installDonations(client:Client,guildId:string,dashboard:()=>string){
  const ask=()=>void askAboutDonations(client,guildId,dashboard()).catch(e=>console.warn('[donations]',e.message??e));
  client.once('clientReady',()=>{ask();setInterval(ask,60_000).unref();});
}
