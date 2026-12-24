/** The "Request VOD review" button in the thread of a clip. */
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,MessageFlags} from 'discord.js';
const REVIEW_ROLE=process.env.VOD_REVIEW_ROLE_ID||'1585730565699805275';
type Store={set:(key:string,value:string,ex:'EX',seconds:number,nx:'NX')=>Promise<unknown>;sadd:(key:string,value:string)=>Promise<unknown>;del:(key:string)=>Promise<unknown>};
export async function handleReplayReview(interaction:any,redis:Store,dashboard:string){
  if(!interaction.isButton?.()||!interaction.customId.startsWith('replay:review:'))return false;
  const id=interaction.customId.slice(14);if(!/^[A-Za-z0-9]{22}$/.test(id))return false;
  const key=`replay:review:${id}`;
  // The role is called once for each clip, even when two people press together.
  if(!await redis.set(key,interaction.user.id,'EX',30*86400,'NX')){await interaction.reply({content:'A review was already requested for this clip.',flags:MessageFlags.Ephemeral});return true;}
  try{
    await interaction.reply({content:`<@&${REVIEW_ROLE}> ${interaction.user} asks for a VOD review of this clip.`,allowedMentions:{parse:[],roles:[REVIEW_ROLE]},
      components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open in Video Review').setURL(`${dashboard}/dashboard/battle-review?clip=${id}`))]});
  }catch(error){await redis.del(key);throw error;}
  // The dashboard then fetches the whole clip while the player's PC is still on.
  await redis.sadd(`replay:${interaction.guildId}:wanted`,id).catch(()=>{});
  await interaction.message.edit({components:[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(interaction.customId).setStyle(ButtonStyle.Secondary).setLabel('VOD review requested').setDisabled(true))]}).catch(()=>{});
  return true;
}
