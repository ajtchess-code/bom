import {discordDmsMuted} from '@bom/db';
import {sendBotDm} from './dmDelivery.js';
import {db,oneOrNone} from '@bom/db';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,MessageFlags} from 'discord.js';
import {pbRate} from '@bom/shared';
const guildId=process.env.DISCORD_GUILD_ID??'';
const dashboard=(process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');
export function installPBInvitations(client:any,signup:(interaction:any,battleId:string)=>Promise<any>){
 let running=false;
 async function tick(){if(running||!client.isReady())return;running=true;try{
  // Claims survive restart: an uncertain delivery is never automatically sent twice.
  await db.query(`UPDATE pb_invitations SET status='FAILED',error='Delivery interrupted; verify with the member before contacting again.',updated_at=NOW() WHERE guild_id=$1 AND status='SENDING' AND updated_at<NOW()-INTERVAL '10 minutes'`,[guildId]);
  const row=await oneOrNone<any>(`UPDATE pb_invitations SET status='SENDING',updated_at=NOW() WHERE id=(SELECT id FROM pb_invitations WHERE guild_id=$1 AND status='QUEUED' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[guildId]);if(!row)return;
  try{const b=await oneOrNone<any>('SELECT * FROM pb_battles WHERE id=$1 AND guild_id=$2',[row.battle_id,guildId]);const signed=await oneOrNone('SELECT id FROM pb_signups WHERE battle_id=$1 AND user_id=$2',[row.battle_id,row.user_id]);if(!b||b.status!=='OPEN'||signed){await db.query(`UPDATE pb_invitations SET status='SKIPPED',error='Battle closed or member already signed up.',updated_at=NOW() WHERE id=$1`,[row.id]);return;}
   if(await discordDmsMuted(String(row.user_id))){await db.query(`UPDATE pb_invitations SET status='SKIPPED',error='suppressed_by_dm_mute',updated_at=NOW() WHERE id=$1`,[row.id]);return;}
   const guild=await client.guilds.fetch(guildId);const member=await guild.members.fetch(row.user_id);if(member.user.bot)throw new Error('bot_member');const unix=b.starts_at?Math.floor(new Date(b.starts_at).getTime()/1000):null,when=unix?`**Starts <t:${unix}:R>**\n<t:${unix}:F>`:'**The time will be announced.**';
   const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`pbinvite:${row.id}`).setLabel('Sign up').setStyle(ButtonStyle.Success));if(/^https?:\/\//.test(dashboard))buttons.addComponents(new ButtonBuilder().setURL(`${dashboard}/dashboard/port-battles?battle=${b.id}`).setLabel('View the battle').setStyle(ButtonStyle.Link));
   const message=await sendBotDm(member,{embeds:[{title:`Port Battle · ${b.port_name}`,description:`Your officers invite you to sign up.\n\n**${pbRate(b.rate)}** · ${b.attacker||'TBD'} vs ${b.defender||'TBD'}\n${when}\n\nPress Sign up to choose your roles. Signing up does not guarantee a roster slot. The dashboard shows any schedule changes.`,color:0xD9AA3C}],components:[buttons],allowedMentions:{parse:[]}});await db.query(`UPDATE pb_invitations SET status='SENT',message_id=$2,error=NULL,updated_at=NOW() WHERE id=$1`,[row.id,message.id]);
  }catch(e:any){await db.query(`UPDATE pb_invitations SET status='FAILED',error=$2,updated_at=NOW() WHERE id=$1`,[row.id,Number(e?.code)===50007?'Member has closed DMs.':'Unable to deliver. Check membership, bot access, and Discord availability.']);}
 }catch(e){console.warn('[pb-invitations] queue unavailable');}finally{running=false;}}
 const timer=setInterval(()=>void tick(),2000);timer.unref();client.once('clientReady',()=>void tick());
 // Sign up opens the role pop-up straight away (a pop-up can't follow a deferred reply), so checks come first.
 const handle=async(i:any)=>{if(!i.isButton()||!i.customId.startsWith('pbinvite:'))return;const say=(content:string)=>i.reply({content,...(i.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
  try{const row=await oneOrNone<any>('SELECT * FROM pb_invitations WHERE id=$1 AND guild_id=$2',[i.customId.slice(9),guildId]);if(!row||row.user_id!==i.user.id)return void await say('This invitation belongs to another member.');
   const b=await oneOrNone<any>('SELECT * FROM pb_battles WHERE id=$1 AND guild_id=$2',[row.battle_id,guildId]);if(!b||b.status!=='OPEN')return void await say('Signup is closed or this battle has started.');
   await signup(i,b.id);}catch(e:any){console.warn('[pb-invitations] signup failed',e?.message??e);await say('Signup is unavailable right now. Try the signup post or the dashboard.');}};
 client.on('interactionCreate',handle);
 return {tick,stop:()=>{clearInterval(timer);client.off('interactionCreate',handle);}};
}

