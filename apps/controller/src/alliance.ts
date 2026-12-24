/** "I am in the Alliance" on the welcome panel: choose a guild, and a leader of that guild decides. */
import {randomUUID} from 'node:crypto';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,MessageFlags,PermissionFlagsBits,StringSelectMenuBuilder} from 'discord.js';
import {db,many,oneOrNone} from '@bom/db';
import {ALLIANCE} from '@bom/shared';

const quiet={parse:[] as any[]};
const list=(v:unknown):string[]=>{try{const x=typeof v==='string'?JSON.parse(v):v;return Array.isArray(x)?x.map(String):[];}catch{return [];}};
export const allianceButton=()=>new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel('I am in the Alliance').setCustomId('alliance:start');

async function guildRoles(guild:any){
  const [rules,links]=await Promise.all([many<any>(`SELECT role_id,prefix FROM guild_prefix_rules WHERE guild_id=$1`,[guild.id]),many<any>(`SELECT source_role_id,destination_role_ids FROM role_connections WHERE guild_id=$1`,[guild.id])]);
  const linked=new Set(links.filter(l=>list(l.destination_role_ids).includes(ALLIANCE.member)).map(l=>String(l.source_role_id)));
  const all=rules.map(r=>({roleId:String(r.role_id),prefix:String(r.prefix)})).filter(r=>guild.roles.cache.has(r.roleId));
  return {all,allied:all.filter(r=>linked.has(r.roleId)).sort((a,b)=>a.prefix.localeCompare(b.prefix))};
}
const choices=(guilds:{roleId:string;prefix:string}[],guild:any)=>{
  const rows=[];
  for(let i=0;i<guilds.length&&i<125;i+=25)rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(`alliance:pick:${i}`).setPlaceholder(guilds.length>25?`Guilds ${guilds[i]!.prefix} to ${guilds[Math.min(i+24,guilds.length-1)]!.prefix}`:'Choose your guild')
    .addOptions(guilds.slice(i,i+25).map(g=>{const name=String(guild.roles.cache.get(g.roleId)?.name??'');return {label:g.prefix.slice(0,100),value:g.roleId,...(name&&!g.prefix.includes(name)?{description:name.slice(0,100)}:{})};}))));
  return rows;
};
/** Why this member cannot ask now, or null. */
async function refusal(member:any,all:{roleId:string;prefix:string}[]){
  const has=all.find(g=>member.roles.cache.has(g.roleId));if(has)return `You already have the role of **${has.prefix}**.`;
  const open=await oneOrNone<any>(`SELECT prefix FROM alliance_requests WHERE guild_id=$1 AND user_id=$2 AND status IN ('PENDING','PROCESSING') AND created_at>NOW()-INTERVAL '1 day'`,[member.guild.id,member.id]);
  return open?`Your request for **${open.prefix}** is waiting for a leader of that guild.`:null;
}
const leadersOf=(guild:any,roleId:string)=>[...(guild.roles.cache.get(roleId)?.members?.values()??[])].filter((m:any)=>m.roles.cache.has(ALLIANCE.leader)&&!m.user.bot);
const canDecide=(member:any,roleId:string)=>(member.roles.cache.has(ALLIANCE.leader)&&member.roles.cache.has(roleId))||member.permissions.has(PermissionFlagsBits.ManageGuild);

async function ask(interaction:any,roleId:string){
  const guild=interaction.guild,{all,allied}=await guildRoles(guild),target=allied.find(g=>g.roleId===roleId);
  if(!target)return 'This guild is not in the alliance any more. Press the button again to see the current list.';
  const no=await refusal(interaction.member,all);if(no)return no;
  const again=await oneOrNone<any>(`SELECT 1 FROM alliance_requests WHERE guild_id=$1 AND user_id=$2 AND role_id=$3 AND status='DENIED' AND decided_at>NOW()-INTERVAL '1 hour'`,[guild.id,interaction.user.id,roleId]);
  if(again)return `A leader of **${target.prefix}** denied your request a moment ago. Talk to them first.`;
  const channel=await guild.channels.fetch(ALLIANCE.channel).catch(()=>null);if(!channel?.isTextBased?.())return 'Requests cannot be sent right now. Please tell an Admiral.';
  await db.query(`UPDATE alliance_requests SET status='CANCELLED',decided_at=NOW() WHERE guild_id=$1 AND user_id=$2 AND status IN ('PENDING','PROCESSING') AND created_at<=NOW()-INTERVAL '1 day'`,[guild.id,interaction.user.id]);
  const id=randomUUID().replace(/-/g,'').slice(0,20),added=await db.query(`INSERT INTO alliance_requests(id,guild_id,user_id,role_id,prefix,channel_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[id,guild.id,interaction.user.id,roleId,target.prefix,channel.id]);
  if(!added.rowCount)return 'You already have a request that is waiting.';
  // Everyone's roles must be known to find the leaders.
  if(guild.members.cache.size<guild.memberCount)await guild.members.fetch().catch(()=>{});
  const leaders=leadersOf(guild,roleId).slice(0,20),member=interaction.member;
  const embed=new EmbedBuilder().setColor(0x5865f2).setTitle(`${target.prefix} membership request`).setThumbnail(member.displayAvatarURL({size:128}))
    .setDescription(`${member} says they are in **${target.prefix}** and asks for <@&${roleId}>.`)
    .addFields({name:'Name',value:String(member.displayName).slice(0,200),inline:true},{name:'Username',value:`@${member.user.username}`,inline:true},{name:'Discord account made',value:`<t:${Math.floor(member.user.createdTimestamp/1000)}:R>`,inline:true}).setTimestamp();
  const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Success).setLabel('Approve').setCustomId(`alliance:yes:${id}`),new ButtonBuilder().setStyle(ButtonStyle.Danger).setLabel('Deny').setCustomId(`alliance:no:${id}`));
  try{
    const message=await channel.send({content:leaders.length?leaders.map((m:any)=>`${m}`).join(' '):`${target.prefix} has no alliance leader on this server yet, so an Admiral needs to decide.`,embeds:[embed],components:[buttons],allowedMentions:{parse:[],users:leaders.map((m:any)=>m.id)}});
    await db.query(`UPDATE alliance_requests SET message_id=$2 WHERE id=$1`,[id,message.id]);
  }catch(e){await db.query(`DELETE FROM alliance_requests WHERE id=$1`,[id]);throw e;}
  return `Your request was sent to the leaders of **${target.prefix}**. You get the role when one of them approves it.`;
}

async function decide(interaction:any,yes:boolean,id:string){
  const row=await oneOrNone<any>(`SELECT * FROM alliance_requests WHERE guild_id=$1 AND id=$2`,[interaction.guildId,id]);
  if(!row)return 'This request no longer exists.';
  if(!canDecide(interaction.member,String(row.role_id)))return `Only an alliance leader of **${row.prefix}** can decide this.`;
  // One decision counts, also when two leaders press at the same time.
  const mine=await db.query(`UPDATE alliance_requests SET status='PROCESSING',decided_by=$2 WHERE id=$1 AND status='PENDING'`,[id,interaction.user.id]);
  if(!mine.rowCount)return 'This request was already decided.';
  let status=yes?'APPROVED':'DENIED',line=yes?`Approved by ${interaction.user}`:`Denied by ${interaction.user}`;
  try{
    const member=await interaction.guild.members.fetch({user:String(row.user_id),force:true}).catch((e:any)=>{if(Number(e.code)===10007)return null;throw e;});
    if(!member){status='CANCELLED';line='Closed: they have left the server';}
    else if(yes)await member.roles.add(String(row.role_id),`Approved for ${row.prefix} by ${interaction.user.tag}`);
    await db.query(`UPDATE alliance_requests SET status=$2,decided_at=NOW() WHERE id=$1`,[id,status]);
    if(member&&status!=='CANCELLED')await member.send({content:yes?`Welcome aboard! You now have the role of **${row.prefix}** in Band of Misfits.`:`Your request for the role of **${row.prefix}** in Band of Misfits was denied. Talk to a leader of your guild if this is wrong.`,allowedMentions:quiet}).catch(()=>{});
  }catch(e:any){
    await db.query(`UPDATE alliance_requests SET status='PENDING',decided_by=NULL WHERE id=$1 AND status='PROCESSING'`,[id]).catch(()=>{});
    return `This did not work: ${String(e.message??e).slice(0,200)}. The request is still open.`;
  }
  const embed=EmbedBuilder.from(interaction.message.embeds[0]).setColor(status==='APPROVED'?0x23a55a:status==='DENIED'?0xda373c:0x80848e).addFields({name:'Decision',value:line});
  await interaction.message.edit({content:interaction.message.content,embeds:[embed],components:[],allowedMentions:quiet}).catch(()=>{});
  return status==='APPROVED'?`<@${row.user_id}> now has the role of **${row.prefix}**.`:status==='DENIED'?'The request was denied and closed.':'They have left the server, so the request was closed.';
}

export async function handleAllianceInteraction(interaction:any){
  const id=String(interaction.customId??'');if(!id.startsWith('alliance:')||!interaction.guild)return false;
  const [,action,value]=id.split(':');
  if(action==='pick')await interaction.deferUpdate();else await interaction.deferReply({flags:MessageFlags.Ephemeral});
  if(action==='start'){
    const {all,allied}=await guildRoles(interaction.guild),no=await refusal(interaction.member,all);
    await interaction.editReply(no?{content:no}:allied.length?{content:'What guild are you in?',components:choices(allied,interaction.guild)}:{content:'No guilds are in the alliance yet.'});
  }
  else if(action==='pick')await interaction.editReply({content:await ask(interaction,String(interaction.values?.[0])),components:[]});
  else if(action==='yes'||action==='no')await interaction.editReply({content:await decide(interaction,action==='yes',String(value)),allowedMentions:quiet});
  return true;
}
