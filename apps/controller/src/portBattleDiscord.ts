/** Port battles in Discord: signup panels, the schedule, reminders, clean-up, and the sweep that keeps them current. */
import {signupPanel,samePBPanel,pbRow,pbButton,rosterPanel,schedulePanel,indexPanel,schedulePanels} from './pbPresentation.js';
import {deferInteractionReply,editInteractionReply,discordErrorSummary} from './interactionReply.js';
import {MessageFlags,ActionRowBuilder,ButtonBuilder,ButtonStyle,TextInputBuilder,TextInputStyle,ModalBuilder,PermissionFlagsBits} from 'discord.js';
import {cleanPbRoles} from '@bom/shared';
import {roleFormBattles,type RoleFormMine,buildRoleModal,parseRoleForm} from './pbRoleForm.js';
import {oneOrNone,db,many,pool} from '@bom/db';
import {fetchPBMessage,upsertPBMessage,removeLegacyFleetPanels} from './pbMessages.js';
import {redis} from '@bom/redis';
import {ensureBattleArtwork} from './pbArtwork.js';
import {ensurePBEmojis} from './pbEmojis.js';
import {canDiscordDm} from './notifications.js';
import {sendBotDm} from './dmDelivery.js';
import {deliverBattleCancellations} from './pbCancellation.js';
import {createPBOperations} from './pbOperations.js';
import {syncAarPosts,deliverAarSends} from './pbAarPost.js';
import {guildId,hasDashboardAdmin,client,diagWarn,diag} from './bot.js';
const pbLanguages=await import(new URL("../../../tools/misfit/threads.mjs",import.meta.url).href);

export async function wosbApi(path:string,userId:string,init:RequestInit={}){
  const base=(process.env.INTERNAL_API_URL??"http://127.0.0.1:4100").replace(/\/$/,"");
  const headers=new Headers(init.headers);headers.set("x-internal-token",process.env.INTERNAL_API_TOKEN??"");headers.set("x-discord-user-id",userId);if(init.body&&!headers.has("content-type"))headers.set("content-type","application/json");
  const r=await fetch(`${base}/v1/wosb${path}`,{...init,headers,signal:AbortSignal.timeout(15_000)});const text=await r.text();let body:any={};try{body=text?JSON.parse(text):{};}catch{body={error:text||`HTTP ${r.status}`};}if(!r.ok)throw Object.assign(new Error(body?.message??body?.error??`WoSB request failed (${r.status})`),{status:r.status,body});return body;
}
function pbDate(v:any){if(!v)return 'Time to be set';const d=new Date(v);return `<t:${Math.floor(d.getTime()/1000)}:F> · <t:${Math.floor(d.getTime()/1000)}:R>`;}
// A link-button row into the dashboard, or nothing when no public URL is set.
function dashboardLinkRow(label:string,path:string):any[]{const base=(process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');return base?[{type:1,components:[{type:2,style:5,label,url:base+path}]}]:[];}
export function pbComponents(detail:any,userId:string){
 const b=detail?.battle??{},signups=Array.isArray(detail?.signups)?detail.signups:[];
 return signupPanel(b,signups,{...pbLegacyOptions(),banner:pbStaticArt('signup'),rows:pbSignupRows(b)}).components as any;
}
async function firstOpenBattle(userId:string){const battles=await wosbApi('/port-battles',userId);const active=(Array.isArray(battles)?battles:[]).filter((b:any)=>b.status==='OPEN').sort((a:any,b:any)=>(Date.parse(a.starts_at||'2999-01-01')-Date.parse(b.starts_at||'2999-01-01')));if(!active.length)return null;return wosbApi(`/port-battles/${active[0].id}`,userId);}
export async function handlePb(interaction:any){await deferInteractionReply(interaction,{flags:MessageFlags.IsComponentsV2|MessageFlags.Ephemeral});try{const detail=await firstOpenBattle(interaction.user.id);if(!detail)return void await editInteractionReply(interaction,{components:[{type:17,accent_color:0x6B7280,components:[{type:10,content:'### Port Battles'},{type:10,content:'There are no open Port Battle signups right now.'}]},...dashboardLinkRow('See all battles','/dashboard/port-battles')] as any});return void await editInteractionReply(interaction,{components:[...pbComponents(detail,interaction.user.id),...dashboardLinkRow('Open in dashboard',`/dashboard/port-battles?battle=${detail?.battle?.id??''}`)]});}catch(err:any){return void await editInteractionReply(interaction,{components:[{type:17,accent_color:0x9F4A3E,components:[{type:10,content:'### Port Battles unavailable'},{type:10,content:String(err?.message??err).slice(0,1800)}]}] as any});}}
// Quick status buttons (running late, standby, tensioning) keep the roles already on your signup for this battle.
export async function pbQuick(interaction:any,battleId:string,status:'ATTENDING'|'LATE'|'WAITLIST'|'TENSIONING',lateMinutes=0){const detail=await wosbApi(`/port-battles/${battleId}`,interaction.user.id),self=(detail.signups??[]).find((x:any)=>String(x.user_id)===String(interaction.user.id)),roles=cleanPbRoles(self?.ships);if(!roles.length&&(status==='ATTENDING'||status==='LATE'))throw new Error('Choose your roles first: press Sign up on this battle.');await wosbApi(`/port-battles/${battleId}/signup`,interaction.user.id,{method:'POST',body:JSON.stringify({displayName:interaction.member?.displayName??interaction.user.globalName??interaction.user.username,status,roles,hornCapable:self?.horn_capable??false,hornPreferred:false,flareCapabilities:self?.flare_capabilities??[],lateMinutes})});const detailAfter=await wosbApi(`/port-battles/${battleId}`,interaction.user.id);void syncPortBattleDiscord(true).catch(error=>console.warn('[port-battle] signup refresh failed',error));return detailAfter;}

// ---- Role signup pop-up: one dropdown per open battle (up to four), plus Horn / Gold Flare ----
const pbStartsIn=(iso?:string|null)=>{if(!iso)return '';const mins=Math.round((new Date(iso).getTime()-Date.now())/60000);if(mins<=0)return 'started';if(mins<90)return `in ${mins} min`;const h=Math.round(mins/60);return h<48?`in ${h}h`:`in ${Math.round(h/24)} days`;};
async function pbRoleFormData(userId:string,focusId:string){
 const list=await wosbApi('/port-battles',userId);
 const open=(Array.isArray(list)?list:[]).filter((b:any)=>b.status==='OPEN'),battles=roleFormBattles(open,focusId);
 const details=await Promise.all(battles.map(b=>wosbApi(`/port-battles/${b.id}`,userId).catch(()=>null)));
 const mine:Record<string,RoleFormMine&{status?:string,late?:number}>={};let horn=false,flare=false;
 battles.forEach((b,i)=>{const self=(details[i]?.signups??[]).find((x:any)=>String(x.user_id)===String(userId));if(self?.horn_capable)horn=true;if((self?.flare_capabilities??[]).includes('Gold Flare'))flare=true;mine[b.id]={roles:cleanPbRoles(self?.ships),signedUp:Boolean(self),status:self?.signup_status,late:Number(self?.late_minutes??0)};});
 return {open,battles,mine,horn,flare};
}
export async function pbOpenForm(interaction:any,battleId:string){
 const {battles,mine,horn,flare}=await pbRoleFormData(interaction.user.id,battleId);
 if(!battles.some(b=>b.id===battleId))return void await interaction.reply({content:'Signups for this battle are closed.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})});
 await interaction.showModal(buildRoleModal(battles,mine,{horn,flare},pbStartsIn));
}
export async function pbSubmitRoles(interaction:any,focusId:string){
 await deferInteractionReply(interaction,interaction.guildId?{flags:MessageFlags.Ephemeral}:{});
 const {open,mine}=await pbRoleFormData(interaction.user.id,focusId),known=await Promise.all(open.map(async(b:any)=>{if(mine[b.id])return [b.id,mine[b.id]] as const;const d=await wosbApi(`/port-battles/${b.id}`,interaction.user.id).catch(()=>null),self=(d?.signups??[]).find((x:any)=>String(x.user_id)===String(interaction.user.id));return [b.id,{roles:cleanPbRoles(self?.ships),signedUp:Boolean(self),status:self?.signup_status,late:Number(self?.late_minutes??0)}] as const;}));
 const was=new Map<string,any>(known),{picks,horn,flare}=parseRoleForm(interaction.fields,open.map((b:any)=>b.id));
 const name=interaction.member?.displayName??interaction.user.globalName??interaction.user.username,lines:string[]=[];
 const focusEmpty=picks[focusId]&&!picks[focusId].length&&!was.get(focusId)?.signedUp;
 for(const b of open){const roles=picks[b.id];if(!roles)continue;const before=was.get(b.id);
  try{
   if(roles.length){const status=before?.signedUp&&before.status!=='TENSIONING'?before.status:'ATTENDING';await wosbApi(`/port-battles/${b.id}/signup`,interaction.user.id,{method:'POST',body:JSON.stringify({displayName:name,status,lateMinutes:status==='LATE'?before?.late||15:0,roles,hornCapable:horn,hornPreferred:false,flareCapabilities:flare?['Gold Flare']:[]})});lines.push(`**${b.port_name}**: ${roles.join(', ')}`);}
   else if(before?.signedUp){await wosbApi(`/port-battles/${b.id}/signup`,interaction.user.id,{method:'DELETE'});lines.push(`**${b.port_name}**: left this battle`);}
  }catch(err:any){lines.push(`**${b.port_name}**: ${/signup_closed/.test(String(err?.body?.error??err?.message))?'signups are closed':`couldn't save (${String(err?.message??err).slice(0,120)})`}`);}
 }
 void syncPortBattleDiscord(true).catch((error)=>console.warn('[port-battle] role signup refresh failed',error));
 const again=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`pb:form:${focusId}`).setLabel(focusEmpty&&!lines.length?'Choose my roles':'Edit my signups').setStyle(focusEmpty&&!lines.length?ButtonStyle.Primary:ButtonStyle.Secondary));
 if(!lines.length)return void await editInteractionReply(interaction,{content:focusEmpty?'Pick at least one role to sign up.':'No changes.',components:[again]});
 const duties=[horn?'Horn':'',flare?'Gold Flare':''].filter(Boolean);
 return void await editInteractionReply(interaction,{content:[...lines,...(duties.length?[`Duties: ${duties.join(', ')}`]:[])].join('\n'),components:[again]});
}
export function pbLateModal(battleId:string){const input=new TextInputBuilder().setCustomId('minutes').setLabel('How many minutes late?').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(4).setPlaceholder('15');return new ModalBuilder().setCustomId(`pb:latemodal:${battleId}`).setTitle('Running Late').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));}


type PbDiscordSettings={guild_catalog?:any;schedule_message_ids?:any;duty_emojis?:any;guild_id:string;signup_channel_id:string|null;roster_channel_id:string|null;schedule_channel_id:string|null;manager_role_id:string|null;signup_role_id:string|null;schedule_message_id:string|null;signup_landing_message_id:string|null;signup_index_message_id:string|null;roster_landing_message_id:string|null;roster_index_message_id:string|null;enabled:boolean};
export function pbDashboardUrl(){return (process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');}
export async function pbSettings(){return oneOrNone<PbDiscordSettings>(`SELECT * FROM pb_discord_settings WHERE guild_id=$1`,[guildId]);}
export async function handlePbAdmin(interaction:any){
  if(!hasDashboardAdmin(interaction)&&!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))return void await interaction.reply({flags:MessageFlags.Ephemeral,content:'You need Manage Server or the dashboard administrator role to configure Port Battles.'});
  const sub=interaction.options.getSubcommand();
  await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral});
  if(sub==='setup'){
    const signup=interaction.options.getChannel('signup_channel',true),roster=interaction.options.getChannel('roster_channel',true),schedule=interaction.options.getChannel('schedule_channel',true),manager=interaction.options.getRole('manager_role',true),signupRole=interaction.options.getRole('signup_role',false),schedulerRole=interaction.options.getRole('alliance_scheduler_role',false);
    if(schedulerRole?.id===guildId)return void await editInteractionReply(interaction,'Choose a specific role for alliance scheduling, not @everyone.');
    await db.query(`INSERT INTO pb_discord_settings(guild_id,signup_channel_id,roster_channel_id,schedule_channel_id,manager_role_id,signup_role_id,updated_by,alliance_scheduler_role_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(guild_id) DO UPDATE SET signup_channel_id=EXCLUDED.signup_channel_id,roster_channel_id=EXCLUDED.roster_channel_id,schedule_channel_id=EXCLUDED.schedule_channel_id,manager_role_id=EXCLUDED.manager_role_id,signup_role_id=EXCLUDED.signup_role_id,alliance_scheduler_role_id=COALESCE(EXCLUDED.alliance_scheduler_role_id,pb_discord_settings.alliance_scheduler_role_id),enabled=TRUE,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`,[guildId,signup.id,roster.id,schedule.id,manager.id,signupRole?.id??null,interaction.user.id,schedulerRole?.id??null]);
    await syncPortBattleDiscord(true);
    return void await editInteractionReply(interaction,`Port Battles configured. Signup: <#${signup.id}> · Roster: <#${roster.id}> · Schedule: <#${schedule.id}> · Managers: <@&${manager.id}>${signupRole?` · Signup role: <@&${signupRole.id}>`:''}${schedulerRole?` · Alliance schedulers: <@&${schedulerRole.id}>`:''}.`);
  }
  await syncPortBattleDiscord(true);
  return void await editInteractionReply(interaction,'Port Battle schedule, signup cards and rosters refreshed.');
}
/** Bump when the port battle banners or crest change, so Discord fetches the new pictures instead of its cached copies. */
const PB_ART_VERSION='crest-2026-12';
function pbStaticArt(kind:'signup'|'schedule'|'officers'='signup'){const base=pbDashboardUrl();if(!base)return null;const file=kind==='schedule'?'pb-schedule-banner.png':kind==='officers'?'pb-officers-banner.png':'pb-signups-banner.png';return `${base}/wosb/pb/${file}?v=${PB_ART_VERSION}`;}
async function pbTextChannel(id:string|null){if(!id)return null;const ch=await client.channels.fetch(id).catch(()=>null);return ch?.isTextBased()&&'messages' in ch?ch as any:null;}
const pbFetchMessage=fetchPBMessage;
async function pbUpsertMessage(channel:any,messageId:string|null,payload:any,key?:string,artwork?:{url:string|null;render:(lang:string)=>Promise<string|null>}){return pbLanguages.mirror(await upsertPBMessage(channel,messageId,payload,key,client.user?.id),payload,key,upsertPBMessage,redis,artwork);}
async function pbSurfaceMessage(channel:any,id:string|null,payload:any,opts:any={}){const message=await originalPbSurface(channel,id,payload,opts);return pbLanguages.mirror(message,payload,opts.label,upsertPBMessage,redis);}
async function originalPbSurface(channel:any,messageId:string|null,payload:any,{pin=false,bottom=false,label='BOM Port Battle panel'}={}){let existing=await pbFetchMessage(channel,messageId);if(existing&&bottom&&existing.pinned)await existing.unpin('Soft-sticky navigation').catch(()=>{});if(existing&&bottom){const newer=await channel.messages.fetch({after:String(existing.id),limit:25}).catch(()=>null);const shouldMove=newer?.some?.((m:any)=>!m.system&&String(m.id)!==String(existing.id));if(shouldMove){if(existing.pinned)await existing.unpin(`Repositioning ${label}`).catch(()=>{});try{await existing.delete();existing=null;}catch(err:any){if(Number(err?.code)===10008)existing=null;else throw err;}}}if(existing){try{if(!samePBPanel(existing,payload))await existing.edit(payload.flags===32768?{...payload,content:null,embeds:[]}:payload);if(existing.pinned)await existing.unpin('BOM panels use bottom placement').catch(()=>{});return existing;}catch(err:any){if(Number(err?.code)!==10008)throw err;existing=null;}}const msg=await channel.send(payload);return msg;}
async function pbDeleteSurface(channel:any,messageId:string|null){
 if(!messageId)return;
 if(!channel)throw new Error(`Cannot delete PB message ${messageId}: channel unavailable`);
 const msg=await pbFetchMessage(channel,messageId);
 if(!msg)return; // Discord 10008 or message already removed.
 try{
  if(msg.pinned)await msg.unpin('Removing obsolete BOM Port Battle panel').catch((err:any)=>diagWarn('port-battle','unable to unpin before deletion',{messageId,error:String(err)}));
  await msg.delete();
  if(pbResetCleanupReport)pbResetCleanupReport.deleted++;
 }catch(err:any){if(Number(err?.code)===10008)return;notePbCleanupFailure('surface deletion',messageId,err);throw err;}
}
// Retired records retain their message IDs so we can remove old Discord cards.
// We only clear pointers after both channels were successfully cleaned.
let pbLastOrphanScanAt=0;
let pbResetCleanupReport:{deleted:number;errors:string[]}|null=null;
function notePbCleanupFailure(stage:string,messageId:string,error:any){
 const detail=`${stage}: ${messageId}: ${JSON.stringify(discordErrorSummary(error))}`.slice(0,280);
 if(pbResetCleanupReport)pbResetCleanupReport.errors.push(detail);
 console.warn('[port-battle] cleanup failed',{stage,messageId,error:discordErrorSummary(error)});
}
async function removeObsoletePbDiscordCards(signupChannel:any,rosterChannel:any,active:any[]){
 let retiredDeleted=0,orphanDeleted=0;
 const inactive=await many<any>(`SELECT id,status,discord_signup_message_id,discord_signup_channel_id,discord_roster_message_id,discord_roster_channel_id FROM pb_battles WHERE guild_id=$1 AND status NOT IN ('OPEN','CLOSED') AND (discord_signup_message_id IS NOT NULL OR discord_roster_message_id IS NOT NULL) ORDER BY updated_at DESC LIMIT 300`,[guildId]);
 for(const battle of inactive){
  let clean=true;
  for(const [id,channelId,fallback] of [[battle.discord_signup_message_id,battle.discord_signup_channel_id,signupChannel],[battle.discord_roster_message_id,battle.discord_roster_channel_id,rosterChannel]] as const){
   if(!id)continue;
   const ch=channelId&&String(channelId)!==String(fallback.id)?await pbTextChannel(String(channelId)):fallback;
   if(!ch){clean=false;continue;}
   try{const msg=await pbFetchMessage(ch,String(id));if(msg){if(msg.pinned)await msg.unpin('Removing cancelled/finished Port Battle').catch(()=>{});await msg.delete();retiredDeleted++;if(pbResetCleanupReport)pbResetCleanupReport.deleted++;}}
   catch(err){clean=false;notePbCleanupFailure('retired battle '+battle.id,String(id),err);}
  }
  if(clean)await db.query(`UPDATE pb_battles SET discord_signup_message_id=NULL,discord_roster_message_id=NULL,discord_signup_channel_id=NULL,discord_roster_channel_id=NULL,last_discord_sync_at=CURRENT_TIMESTAMP WHERE id=$1 AND status NOT IN ('OPEN','CLOSED')`,[battle.id]);
 }
 // Clean older duplicate V2 signup cards whose message IDs are no longer stored.
 // Inspect the bot's own interactive signup cards only; never delete unrelated
 // messages or cards belonging to another bot.
 if(retiredDeleted)console.info('[port-battle] removed retired signup/roster panels',{count:retiredDeleted,records:inactive.length});
 if(Date.now()-pbLastOrphanScanAt<300_000)return;
 pbLastOrphanScanAt=Date.now();
 const activeIds=new Set(active.map(x=>String(x.id)));
 try{
  const recent=await signupChannel.messages.fetch({limit:100});
  for(const msg of recent.values()){
   if(String(msg.author?.id)!==String(client.user?.id))continue;
   const identifiers:string[]=[];
   const walk=(items:any[])=>{for(const item of items??[]){const id=String(item?.customId??item?.custom_id??item?.data?.custom_id??'');const match=/^pb:(?:auto|attending|late|waitlist|detailed|leave|mine):([0-9a-f-]{36})$/i.exec(id);if(match)identifiers.push(match[1]);walk(item?.components??item?.data?.components??[]);}};
   walk(msg.components??[]);
   if(!identifiers.length||identifiers.some(id=>activeIds.has(id)))continue;
   try{await msg.delete();orphanDeleted++;if(pbResetCleanupReport)pbResetCleanupReport.deleted++;}catch(err){notePbCleanupFailure('orphan signup card',String(msg.id),err);}
  }
 }catch(err){console.warn('[port-battle] orphan card scan failed',discordErrorSummary(err));}
 if(orphanDeleted)console.info('[port-battle] removed orphan signup panels',{count:orphanDeleted});
}
// Emergency reset can also find cards from hard-deleted DB records, including
// the older ComponentsV2 roster panels which have no signup buttons.
// Scan recent messages in the configured PB channels only and never delete
// a message posted by another bot, nor any tracked live index or schedule panel.
async function scanEmergencyPbPanels(){
 const settings=await pbSettings();
 if(!settings)return;
 let scheduleIds:any=settings.schedule_message_ids??[];
 if(typeof scheduleIds==='string'){try{scheduleIds=JSON.parse(scheduleIds);}catch{scheduleIds=[];}}
 const protectedIds=new Set<string>([
  settings.signup_index_message_id,settings.roster_index_message_id,
  settings.signup_landing_message_id,settings.roster_landing_message_id,
  settings.schedule_message_id,...(Array.isArray(scheduleIds)?scheduleIds:[])
 ].filter(Boolean).map(String));
 const currentlyActive=await many<any>(`SELECT id,port_name FROM pb_battles WHERE guild_id=$1 AND status IN('OPEN','CLOSED')`,[guildId]);
 const activeIds=new Set(currentlyActive.map((b:any)=>String(b.id)));
 const activePortNames=new Set(currentlyActive.map((b:any)=>String(b.port_name).trim().toLowerCase()));
 for(const [channelId,kind] of [[settings.signup_channel_id,'signup'],[settings.roster_channel_id,'roster'],[settings.schedule_channel_id,'schedule']] as const){
  if(!channelId)continue;
  const channel=await pbTextChannel(String(channelId));
  if(!channel){notePbCleanupFailure('channel unavailable',String(channelId),'No message access');continue;}
  let before:string|undefined;
  try{
   for(let page=0;page<20;page++){
    const batch=await channel.messages.fetch(before?{limit:100,before}:{limit:100});
    if(!batch?.size)break;
    for(const msg of batch.values()){
     if(String(msg.author?.id)!==String(client.user?.id)||protectedIds.has(String(msg.id)))continue;
     const raw=JSON.stringify({content:msg.content,embeds:msg.embeds?.map((e:any)=>e.toJSON?.()??e),components:msg.components?.map((c:any)=>c.toJSON?.()??c)});
     const ids=[...raw.matchAll(/pb:(?:auto|attending|late|waitlist|detailed|leave|mine|panel):(?:signup:|roster:)?([0-9a-f-]{36})/ig)].map(m=>m[1]);
     if(ids.some(id=>activeIds.has(id)))continue;
     const battleTitle=/##\s*Battle of\s+([^\\"\n]+?)(?:\s+—\s+(?:Signups|Cancelled)|\\n|\")/i.exec(raw);
     const heading=String(battleTitle?.[1]??'').trim().toLowerCase();
     if(heading&&activePortNames.has(heading))continue;
     // A missing DB battle may have left orphan V2 cards. Only remove cards
     // with unmistakable PB signatures in the configured PB channels.
     const isBattleCard=kind!=='schedule'&&(ids.length>0||
       (raw.includes('## Battle of ')&&(/Signups|ROSTER|Waitlist|Roster preserved|Cancelled/i.test(raw))));
     const isOldSchedule=kind==='schedule'&&(/## Port Battle Schedule|Port Battle Schedule & Signups/.test(raw));
     if(!isBattleCard&&!isOldSchedule)continue;
     try{if(msg.pinned)await msg.unpin('Removing obsolete fleet panel').catch(()=>{});await msg.delete();if(pbResetCleanupReport)pbResetCleanupReport.deleted++;}
     catch(err){notePbCleanupFailure('stale '+kind+' panel',String(msg.id),err);}
    }
    before=String(batch.last()?.id??'');
    if(page===19&&batch.size===100)notePbCleanupFailure('scan truncated',String(channelId),new Error('The 2,000-message safety limit was reached; older cards may remain.'));
    if(batch.size<100||!before)break;
   }
  }catch(error){notePbCleanupFailure('scan '+kind,String(channelId),error);}
 }
}

async function processPbEmergencyReset(){
 if(!client.isReady())return false;
 // Recover a job left RUNNING by a process crash.
 await db.query(`UPDATE pb_reset_jobs SET status='QUEUED',updated_at=NOW() WHERE guild_id=$1 AND status='RUNNING' AND updated_at<NOW()-INTERVAL '4 minutes'`,[guildId]);
 const job=await oneOrNone<any>(`UPDATE pb_reset_jobs SET status='RUNNING',updated_at=NOW() WHERE id=(SELECT id FROM pb_reset_jobs WHERE guild_id=$1 AND status='QUEUED' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,[guildId]);
 if(!job)return false;
 pbResetCleanupReport={deleted:0,errors:[]};
 try{
  pbLastOrphanScanAt=0;
  await syncPortBattleDiscord(true); // Remove stored cards, update empty indexes.
  await scanEmergencyPbPanels(); // Handle orphaned cards from hard-deleted records.
  await syncPortBattleDiscord(true); // Return indexes to bottom if messages were removed.
  const report=pbResetCleanupReport;
  const status=report?.errors.length?'PARTIAL':'COMPLETED';
  await db.query(`UPDATE pb_reset_jobs SET status=$2,removed_discord_messages=$3,cleanup_errors=$4::jsonb,updated_at=NOW(),completed_at=NOW() WHERE id=$1`,[job.id,status,report?.deleted??0,JSON.stringify(report?.errors??[])]);
  console.info('[port-battle] emergency reset completed',{jobId:job.id,affectedBattles:Array.isArray(job.affected_battles)?job.affected_battles.length:0,removedMessages:report?.deleted??0,status,errors:report?.errors.length??0});
 }catch(error){
  const report=pbResetCleanupReport;
  const message=String(error instanceof Error?error.message:error).slice(0,280);
  await db.query(`UPDATE pb_reset_jobs SET status='PARTIAL',removed_discord_messages=$2,cleanup_errors=$3::jsonb,updated_at=NOW(),completed_at=NOW() WHERE id=$1`,[job.id,report?.deleted??0,JSON.stringify([...(report?.errors??[]),message])]).catch(()=>{});
  console.warn('[port-battle] emergency reset partially completed',{jobId:job.id,error:message});
 }finally{pbResetCleanupReport=null;}
 return true;
}
const pbCleanedRosterChannels=new Set<string>();
export let pbSyncPromise:Promise<void>|null=null;
let pbResyncRequested=false;
function pbLegacyOptions(page=0){const base=pbDashboardUrl();return {base,guildId:guildId!,page,thumbnail:base?`${base}/wosb/pb/bom-logo.png?v=${PB_ART_VERSION}`:null};}
function pbSignupRows(b:any){if(b.status!=='OPEN')return [];return [pbRow(pbButton('Sign up',`pb:form:${b.id}`,3)),pbRow(pbButton('Running Late',`pb:late:${b.id}`),pbButton('Standby',`pb:waitlist:${b.id}`),pbButton('Tensioning (not in PB)',`pb:tension:${b.id}`)),pbRow(pbButton('I can no longer attend',`pb:leave:${b.id}`,4),pbButton('View My Signup',`pb:mine:${b.id}`))];}
export async function pbManagerAllowed(i:any){if(hasDashboardAdmin(i))return true;const cfg=await pbSettings();const roles=Array.isArray(i.member?.roles)?i.member.roles:[...(i.member?.roles?.cache?.keys?.()??[])];return Boolean(cfg?.manager_role_id&&roles.includes(String(cfg.manager_role_id)));}
export async function pbPanelForUser(kind:string,id:string,page:number,uid:string,lang?:string){const o=pbLegacyOptions(page);if(['signup','roster'].includes(kind)){const detail=await wosbApi(`/port-battles/${id}`,uid),cfg=await pbSettings(),guilds=typeof cfg?.guild_catalog==='string'?JSON.parse(cfg.guild_catalog):cfg?.guild_catalog??[];const art=await ensureBattleArtwork(detail.battle,guilds,o.base,lang);detail.signups=await pbLiveNames(detail.signups??[]);return kind==='signup'?signupPanel(detail.battle,detail.signups,{...o,banner:art,rows:pbSignupRows(detail.battle)}):rosterPanel(detail.battle,detail.signups,{...o,banner:art});}const all=await wosbApi('/port-battles',uid),active=(Array.isArray(all)?all:[]).filter((b:any)=>['OPEN','CLOSED'].includes(b.status));return kind==='schedule'?schedulePanel(active,{...o,banner:pbStaticArt('schedule')}):indexPanel(active,{...o,banner:kind==='index'?pbStaticArt('signup'):null},kind==='rosterindex'?'roster':'signup');}
// Display current guild identity and membership rather than stale signup snapshots.
const pbMemberLookupAt=new Map<string,number>();
async function pbLiveNames(signups:any[]){
 const guild=client.guilds.cache.get(guildId!);if(!guild)return signups;
 const cfg=await oneOrNone<any>('SELECT member_role_id,bom2_member_role_id FROM membership_settings WHERE guild_id=$1',[guildId]).catch(()=>null);
 const ids=[...new Set(signups.map((s:any)=>String(s.user_id??'')).filter((id:string)=>/^\d{15,22}$/.test(id)&&!guild.members.cache.has(id)&&Date.now()-(pbMemberLookupAt.get(id)??0)>300000))].slice(0,25);
 if(ids.length){for(const id of ids)pbMemberLookupAt.set(id,Date.now());await guild.members.fetch({user:ids,time:5000}).catch(()=>null);}
 return signups.map((row:any)=>{const member=row.user_id?guild.members.cache.get(String(row.user_id)):null;if(!member)return row;const bom=cfg?.member_role_id&&member.roles.cache.has(String(cfg.member_role_id)),bom2=cfg?.bom2_member_role_id&&member.roles.cache.has(String(cfg.bom2_member_role_id));let name=member.displayName;if(bom||bom2){name=name.replace(/^(?:\s*\[(?:bom(?:\s*2)?)\]\s*)+/i,'').trim();name=`[${bom?'BOM':'BoM 2'}] ${name}`;}return {...row,display_name:name};});
}
async function syncPortBattleDiscordInner(force=false){
 if(!client.isReady())return;const settings=await pbSettings().catch(()=>null);if(!settings?.enabled||!settings.signup_channel_id||!settings.roster_channel_id||!settings.schedule_channel_id)return;
 const [signupChannel,rosterChannel,scheduleChannel]=await Promise.all([pbTextChannel(settings.signup_channel_id),pbTextChannel(settings.roster_channel_id),pbTextChannel(settings.schedule_channel_id)]);if(!signupChannel||!rosterChannel||!scheduleChannel)return;
 if(!pbCleanedRosterChannels.has(rosterChannel.id)){await removeLegacyFleetPanels(rosterChannel,client.user!.id);pbCleanedRosterChannels.add(rosterChannel.id);}
 // Only live battles receive signup/roster cards. Recent cancellations and finished
 // battles must NEVER get republished by the periodic Discord sweep.
 const battles=await many<any>(`SELECT * FROM pb_battles WHERE guild_id=$1 AND status IN ('OPEN','CLOSED') ORDER BY COALESCE(starts_at,'infinity'::timestamptz),created_at`,[guildId]);
 await removeObsoletePbDiscordCards(signupChannel,rosterChannel,battles);
 // The original Python layout has one bottom index, not an extra pinned signup introduction.
 if(settings.signup_landing_message_id){await pbDeleteSurface(signupChannel,settings.signup_landing_message_id);await db.query('UPDATE pb_discord_settings SET signup_landing_message_id=NULL WHERE guild_id=$1',[guildId]);}
 const active:any[]=[],guilds=typeof settings.guild_catalog==='string'?JSON.parse(settings.guild_catalog):settings.guild_catalog??[],o={...pbLegacyOptions(),guilds,dutyEmojis:await ensurePBEmojis(client,guildId!,settings)};
 for(const b of battles){try{const stillLive=await oneOrNone<any>(`SELECT status FROM pb_battles WHERE guild_id=$1 AND id=$2`,[guildId,b.id]);if(!['OPEN','CLOSED'].includes(String(stillLive?.status)))continue;const signups=await pbLiveNames(await many<any>('SELECT * FROM pb_signups WHERE battle_id=$1 ORDER BY created_at',[b.id]));const art=await ensureBattleArtwork(b,guilds,o.base);
  // Render translated art in the background thread queue so the main signup never waits on it.
  const artwork={url:art,render:(lang:string)=>ensureBattleArtwork(b,guilds,o.base,lang)};
  const sm=await pbUpsertMessage(signupChannel,b.discord_signup_message_id,signupPanel(b,signups,{...o,banner:art,rows:pbSignupRows(b)}),`signup:${b.id}`,artwork);
  await db.query('UPDATE pb_battles SET discord_signup_channel_id=$2,discord_signup_message_id=$3 WHERE id=$1',[b.id,signupChannel.id,sm.id]);
  const rm=await pbUpsertMessage(rosterChannel,b.discord_roster_message_id,rosterPanel(b,signups,{...o,banner:art}),`roster:${b.id}`,artwork);
  await db.query(`UPDATE pb_battles SET discord_channel_id=$2,discord_signup_channel_id=$2,discord_signup_message_id=$3,discord_roster_channel_id=$4,discord_roster_message_id=$5,last_discord_sync_at=CURRENT_TIMESTAMP WHERE id=$1`,[b.id,signupChannel.id,sm.id,rosterChannel.id,rm.id]);Object.assign(b,{discord_signup_message_id:sm.id,discord_signup_channel_id:signupChannel.id,discord_roster_message_id:rm.id,discord_roster_channel_id:rosterChannel.id,confirmed_count:signups.filter(s=>s.confirmed_ship).length});
  }catch(error){console.warn('[port-battle] battle panel refresh failed',{battleId:b.id,port:b.port_name,error:discordErrorSummary(error)});}
  if(['OPEN','CLOSED'].includes(b.status))active.push(b);
 }
 const signupIndex=await pbSurfaceMessage(signupChannel,settings.signup_index_message_id,indexPanel(active,{...o,banner:pbStaticArt('signup')}),{bottom:true,label:'Active Port Battle Signups'});if(signupIndex.id!==settings.signup_index_message_id)await db.query('UPDATE pb_discord_settings SET signup_index_message_id=$2 WHERE guild_id=$1',[guildId,signupIndex.id]);
 const rosterIndex=await pbSurfaceMessage(rosterChannel,settings.roster_index_message_id,indexPanel(active,o,'roster'),{bottom:true,label:'Rosters Index'});if(rosterIndex.id!==settings.roster_index_message_id)await db.query('UPDATE pb_discord_settings SET roster_index_message_id=$2 WHERE guild_id=$1',[guildId,rosterIndex.id]);
 if(settings.roster_landing_message_id){await pbDeleteSurface(rosterChannel,settings.roster_landing_message_id);await db.query('UPDATE pb_discord_settings SET roster_landing_message_id=NULL WHERE guild_id=$1',[guildId]);}
 const pages=schedulePanels(active,{...o,banner:pbStaticArt('schedule'),thumbnail:null});let stored:any=settings.schedule_message_ids??[];if(typeof stored==='string')stored=JSON.parse(stored);if(!Array.isArray(stored))stored=[];if(!stored.length&&settings.schedule_message_id)stored=[settings.schedule_message_id];const ids:string[]=[];
 for(let page=0;page<pages.length;page++){const message=await pbUpsertMessage(scheduleChannel,stored[page]??null,pages[page],`schedule:${guildId}:${page}`);ids.push(message.id);await db.query('UPDATE pb_discord_settings SET schedule_message_id=$2,schedule_message_ids=$3::jsonb WHERE guild_id=$1',[guildId,ids[0],JSON.stringify([...ids,...stored.slice(page+1)])]);}
 for(const id of stored.slice(pages.length))await pbDeleteSurface(scheduleChannel,id);await db.query('UPDATE pb_discord_settings SET schedule_message_ids=$2::jsonb WHERE guild_id=$1',[guildId,JSON.stringify(ids)]);
 if(force)diag('port-battle','Legacy-style V2 panels refreshed',{battles:battles.length,active:active.length,signupIndex:signupIndex.id});
}
export async function syncPortBattleDiscord(force=false){if(pbSyncPromise){if(force)pbResyncRequested=true;return pbSyncPromise;}pbSyncPromise=(async()=>{do{pbResyncRequested=false;const lock=await pool.connect();try{const held=await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS held',[`pb-discord:${guildId}`]);if(held.rows[0]?.held){try{await syncPortBattleDiscordInner(force);}finally{await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[`pb-discord:${guildId}`]);}}}finally{lock.release();}}while(pbResyncRequested);})().finally(()=>{pbSyncPromise=null;});return pbSyncPromise;}
/**
 * Fleet changes reach a player as one DM, not one per change: a player's changes are gathered until their signup has
 * been quiet for 60 seconds (or the first change is 5 minutes old), then one message says where they stand now. If
 * the changes cancel out (added then removed, say), no message is sent.
 */
async function deliverPortBattleAssignmentDms(){if(!client.isReady())return;
 const due=await many<any>(`SELECT e.signup_id,array_agg(e.id) AS ids,(array_agg(e.before_state ORDER BY e.created_at))[1] AS first_before,s.user_id,s.confirmed_ship,s.horn_duty,s.flare_duty,s.formation,s.commander_duty,b.port_name,b.starts_at
   FROM pb_assignment_events e JOIN pb_signups s ON s.id=e.signup_id JOIN pb_battles b ON b.id=e.battle_id
   WHERE e.guild_id=$1 AND b.status IN('OPEN','CLOSED') AND e.notified_at IS NULL AND s.user_id IS NOT NULL
   GROUP BY e.signup_id,s.user_id,s.confirmed_ship,s.horn_duty,s.flare_duty,s.formation,s.commander_duty,b.port_name,b.starts_at
   HAVING MAX(e.created_at)<CURRENT_TIMESTAMP-interval '2 minutes' OR MIN(e.created_at)<CURRENT_TIMESTAMP-interval '10 minutes'
   LIMIT 25`,[guildId]);
 for(const row of due){
  const ids=Array.isArray(row.ids)?row.ids:String(row.ids??'').replace(/[{}]/g,'').split(',').filter(Boolean),mark=(error:string|null)=>db.query(`UPDATE pb_assignment_events SET notification_error=$2 WHERE id IN (SELECT (jsonb_array_elements_text($1::jsonb))::uuid)`,[ids,error]);
  // Claim the batch first: only the run that claims every event sends the DM, so a batch can never go out twice.
  // (The db helper sends arrays as JSON, so ids go in as jsonb; a uuid[] cast fails and left batches unmarked.)
  const claimed=await db.query(`UPDATE pb_assignment_events SET notified_at=CURRENT_TIMESTAMP,notification_error='sending' WHERE id IN (SELECT (jsonb_array_elements_text($1::jsonb))::uuid) AND notified_at IS NULL`,[ids]);
  if(claimed.rowCount!==ids.length)continue;
  const before=typeof row.first_before==='string'?JSON.parse(row.first_before):row.first_before??{},now=[row.confirmed_ship,row.horn_duty,row.flare_duty,row.formation,row.commander_duty];
  if(['confirmed_ship','horn_duty','flare_duty','formation','commander_duty'].every((k,i)=>(before[k]??null)===(now[i]??null))){await mark('no_net_change');continue;}
  // Nothing new since the last DM for this signup (e.g. a duty switched off and back on): stay quiet.
  const lastKey=`pb:dm:last:${row.signup_id}`,stateText=JSON.stringify(now.map(x=>x??null));
  if(await redis.get(lastKey).catch(()=>null)===stateText){await mark('same_as_last_dm');continue;}
  let error:string|null=null;
  try{
   if(!await canDiscordDm(String(row.user_id),'battles')){await mark('suppressed_by_preference');continue;}
   const user=await client.users.fetch(String(row.user_id)),bits=now.filter(Boolean);
   await sendBotDm(user,`**Port Battle assignment updated — ${row.port_name}**\n${bits.length?bits.join(' · '):'You are not in the confirmed fleet right now.'}\n${pbDate(row.starts_at)}${pbDashboardUrl()?`\n<${pbDashboardUrl()}/dashboard/port-battles>`:''}`);
   await redis.set(lastKey,stateText,'EX',14*86400).catch(()=>{});
  }catch(err:any){error=String(err?.message??err).slice(0,500);}
  await mark(error);
 }
}
async function deliverPortBattleReminders(){await deliverBattleCancellations(client,guildId!).catch(e=>console.warn('[pb-cancel]',e));if(!client.isReady())return;const rows=await many<any>(`SELECT s.id signup_id,s.user_id,s.display_name,s.confirmed_ship,b.id battle_id,b.port_name,b.starts_at FROM pb_signups s JOIN pb_battles b ON b.id=s.battle_id WHERE b.guild_id=$1 AND b.status IN ('OPEN','CLOSED') AND s.user_id IS NOT NULL AND s.confirmed_ship IS NOT NULL AND b.starts_at>CURRENT_TIMESTAMP AND b.starts_at<=CURRENT_TIMESTAMP+INTERVAL '60 minutes'`,[guildId]);for(const row of rows){const mins=(new Date(row.starts_at).getTime()-Date.now())/60000;const threshold=mins>30?60:mins>15?30:15;const claimed=await oneOrNone<any>(`INSERT INTO pb_reminder_deliveries(battle_id,signup_id,user_id,minutes_before) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING battle_id`,[row.battle_id,row.signup_id,row.user_id,threshold]);if(!claimed)continue;let error:string|null=null;try{if(!await canDiscordDm(String(row.user_id),'battles')){await db.query(`UPDATE pb_reminder_deliveries SET delivery_error='suppressed_by_preference' WHERE battle_id=$1 AND signup_id=$2 AND minutes_before=$3`,[row.battle_id,row.signup_id,threshold]);continue;}if(!(await oneOrNone<any>("SELECT id FROM pb_battles WHERE id=$1 AND status IN('OPEN','CLOSED')",[row.battle_id])))continue;const user=await client.users.fetch(String(row.user_id));await sendBotDm(user,`**Battle of ${row.port_name} — ${threshold}-minute reminder**\nYou are confirmed in **${row.confirmed_ship}**.\n${pbDate(row.starts_at)}${pbDashboardUrl()?`\n${pbDashboardUrl()}/dashboard/port-battles`:''}`);}catch(err:any){error=String(err?.message??err).slice(0,500);}if(error)await db.query(`UPDATE pb_reminder_deliveries SET delivery_error=$4 WHERE battle_id=$1 AND signup_id=$2 AND minutes_before=$3`,[row.battle_id,row.signup_id,threshold,error]);}}
export const pbOperations=createPBOperations(client,guildId!,wosbApi,pbManagerAllowed);
// One sweep at a time: a slow sweep (Discord posts, AARs) must not overlap the next one and repeat its work.
// (A sweep stuck for 5+ minutes no longer blocks the next one.)
async function retireExpiredPortBattlesInController(){
 await db.query(
  `WITH expired AS (
     UPDATE pb_battles
     SET status='FINISHED',
         finished_at=COALESCE(finished_at,now()),
         revision=revision+1,
         updated_at=now()
     WHERE guild_id=$1
       AND status IN('OPEN','CLOSED')
       AND starts_at IS NOT NULL
       AND starts_at<=now()-interval '60 minutes'
     RETURNING id
   )
   INSERT INTO pb_battle_reviews(battle_id,guild_id,result,recorded_by)
   SELECT id,$1,'UNKNOWN','auto-expire'
   FROM expired
   ON CONFLICT(battle_id) DO NOTHING`,
  [guildId],
 );
}
let portBattleSweepRunning=false,portBattleSweepStarted=0;
export async function portBattleSweep(){if(portBattleSweepRunning&&Date.now()-portBattleSweepStarted<300_000)return;portBattleSweepRunning=true;portBattleSweepStarted=Date.now();try{await retireExpiredPortBattlesInController().catch(e=>console.warn('[pb-expire]',e?.message??e));await syncAarPosts(client,guildId!).catch(e=>console.warn('[pb-aar]',e?.message??e));await deliverAarSends(client,guildId!).catch(e=>console.warn('[pb-aar-send]',e?.message??e));await processPbEmergencyReset();const reconcileKey=`pb:reconcile:requested:${guildId}`;const requested=await redis.get(reconcileKey).catch(()=>null);if(requested)await redis.del(reconcileKey).catch(()=>{});if(requested)pbLastOrphanScanAt=0;try{await syncPortBattleDiscord(Boolean(requested));if(requested)await redis.set(`pb:reconcile:last:${guildId}`,JSON.stringify({status:'DONE',at:new Date().toISOString()}),'EX',86400);}catch(err){if(requested)await redis.set(`pb:reconcile:last:${guildId}`,JSON.stringify({status:'FAILED',at:new Date().toISOString(),error:String(err).slice(0,200)}),'EX',86400);throw err;}await deliverPortBattleAssignmentDms().catch(e=>console.warn('[pb-assignment-dm]',e));await deliverPortBattleReminders().catch(e=>console.warn('[pb-reminders]',e));await pbOperations.sweep();}catch(err){console.warn('[port-battle] Discord synchronization failed',err);}finally{portBattleSweepRunning=false;}}
