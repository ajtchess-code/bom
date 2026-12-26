import { installThreadNoticeCleanup,cleanRecentThreadNotices } from "./threadNotices.js";
import { handleEventDonationRequests } from './eventDonationRequests.js';
import { compendiumCommands,compendiumCommandNames,handleCompendiumAutocomplete,handleCompendiumCommand } from "./compendium.js";
import { secretSantaCommands,installSecretSanta,handleSecretSantaInteraction } from "./secretSanta.js";
import { installWinterEvent,handleWinterEventInteraction } from "./winterEvent.js";
import { ensureEventTrophyEmojis } from './eventEmojis.js';
import { handleEventDonations } from './eventDonations.js';
import { installDashboardRoleAudit } from './dashboardRoleAudit.js';
import { installEventTool,notifyEventMessage } from './eventTool.js';
import { musicTrace } from './musicDiagnostics.js';
import { installDmMuteControls,sendBotDm } from './dmDelivery.js';
import { installMisfitAssistant } from './misfitAssistant.js';
import { refreshMembershipSurfaces,markHandledMusicMessage,cancelPendingConsoleMove } from './membership.js';
import { parseMusicMessageRequest } from './musicMessageParser.js';
import { applyMisfitBranding } from './misfitBranding.js';
import { samePBPanel } from './pbPresentation.js';
import { handleLegacyPBControls } from './pbControls.js';
import { editInteractionReply,deferInteractionReply } from './interactionReply.js';
import { installCommunity } from './community.js';
import { handleReplayReview } from './replayClips.js';
import { handleAllianceInteraction } from './alliance.js';
import { installChangelog } from './changelog.js';
import { installGuildLinks } from './guildLinks.js';
import { handleDonation,installDonations } from './donations.js';
import { installPBInvitations } from './pbInvitations.js';
import {
  REST,Routes,SlashCommandBuilder,ContextMenuCommandBuilder,ApplicationCommandType,
  MessageFlags,PermissionFlagsBits,ChannelType
} from "discord.js";
import { randomUUID } from "node:crypto";
import { client,clientId,diag,diagDebug,diagWarn,guildId,hasDashboardAdmin,safeQuery,token } from './bot.js';
import { ephem,safeDeferUpdate,sendEphemeral,unknownInteraction } from './privateReplies.js';
import { handlePb,handlePbAdmin,pbComponents,pbDashboardUrl,pbLateModal,pbManagerAllowed,pbOpenForm,pbOperations,pbPanelForUser,pbQuick,pbSettings,pbSubmitRoles,pbSyncPromise,portBattleSweep,syncPortBattleDiscord,wosbApi } from './portBattleDiscord.js';
import { handleWiki,maybeWikiConversationReply,wikiApi,wikiCorrectionModal } from './wikiConversation.js';
import { startCourier,pickUp } from './courier.js';
import { many,oneOrNone,db,pool } from "@bom/db";
import { redis,keys,enqueue,enqueueAll,requeueFirst,dequeue,dequeueByRequestId,removeQueueAt,replaceQueue,queueItems,getRoomState,publishWorkerCommand,setRoomState,streamTailId } from "@bom/redis";
import { startPreset } from './musicPresets.js';
import { FILTER_PRESETS,SkipMode,musicPreset,tr,type MusicPermission,type QueueItem,type WorkerEvent } from "@bom/shared";
import type { RoomRow } from "./types.js";
import { allocateWorker,releaseWorker,renewRoomLease,quarantineWorker } from "./allocator.js";
import { publicRoomPanel,privatePanel,queuePanel,simpleEphemeral,modalAdd,liveLyricsPanel,filterPanel } from "./ui.js";
import { classify } from "./requests.js";
import { recommend } from "./recommend.js";
import { startEphemeralJanitor,trackEphemeral,renewEphemeral,renewEphemeralByMessage,expireEphemeralNow,editEphemeral,getEphemeral } from "./ephemeral.js";
import { enrichTrack } from "./metadata.js";
import { installHistoryCleanup } from './historyCleanup.js';
import { audit,checkpointRoom,metric,recordWorkerHealth,roomFeatureSettings,smartRecommendation } from "./platform.js";
import { startAutomationEngine } from "./automation.js";
import { feedbackCommands,handleFeedbackCommand,handleFeedbackAdminCommand,handleFeedbackInteraction,startFeedbackAutomation } from "./feedback.js";
import { membershipCommands,installMembership,handleMembershipInteraction } from "./membership.js";
import { recruitmentCommands,installRecruitment,handleRecruitmentInteraction } from "./recruitment.js";
import { banterCommands,installBanter,handleRoast,handleRoastPreference,handleBanterStatus } from './banter.js';
const pbLanguages=await import(new URL("../../../tools/misfit/threads.mjs",import.meta.url).href);
// A rejected background promise (Discord event handler, timer, cache refresh) must not take
// the whole service down; the supervisor restart would drop every in-flight request.
process.on("unhandledRejection",reason=>{console.error("[controller] unhandled promise rejection",reason);});

const voiceBitrateTarget=Math.max(8000,Math.min(384000,Number(process.env.VOICE_BITRATE_TARGET??384000)));
const enforceVoiceBitrate=(process.env.ENFORCE_VOICE_CHANNEL_BITRATE??"true").toLowerCase()!=="false";
installThreadNoticeCleanup(client,guildId);
client.on("error",err=>console.error("[discord] controller client error",err));
client.on("warn",message=>console.warn("[discord] controller warning",message));
// Blocking XREAD calls must never share the general Redis connection.
// A blocked stream read on the shared socket was queueing lease/state commands
// behind it for up to 5 seconds at a time and compounding across controller loops.
const controllerCommandRedis=redis.duplicate();
const workerEventRedis=redis.duplicate();

installDmMuteControls(client);
installDashboardRoleAudit(client,guildId!);
installEventTool(client,guildId!);
installMembership(client,{afterDeskMove:async(channelId:string)=>{const rooms=await many<RoomRow>('SELECT * FROM music_rooms WHERE guild_id=$1 AND text_channel_id=$2',[guildId,channelId]);for(const room of rooms)await refreshPanel(room,true);}});
installCommunity(client);
installGuildLinks(client,guildId);
installDonations(client,guildId,pbDashboardUrl);
installPBInvitations(client,async(interaction,battleId)=>pbOpenForm(interaction,battleId));

installRecruitment(client);
installChangelog(client,guildId);
installBanter(client);
installSecretSanta(client);
installWinterEvent(client,guildId!);
installMisfitAssistant(client,wosbApi,()=>syncPortBattleDiscord(true));
const commands=[
  new ContextMenuCommandBuilder().setName("Translate").setType(ApplicationCommandType.Message),
  new SlashCommandBuilder().setName("wiki").setDescription("Ask the World of Sea Battles Wiki or publish a correction")
    .addSubcommand(sc=>sc.setName("ask").setDescription("Ask a World of Sea Battles question").addStringOption(o=>o.setName("question").setDescription("What do you want to know or calculate?").setRequired(true)))
    .addSubcommand(sc=>sc.setName("search").setDescription("Search the Wiki").addStringOption(o=>o.setName("query").setDescription("Ship, item, port, skill, mine, weapon, etc.").setRequired(true)))
    .addSubcommand(sc=>sc.setName("teach").setDescription("Publish a confirmed Wiki correction (Wiki editors only)").addStringOption(o=>o.setName("correction").setDescription("Example: Beam needs 120 wood per unit, not 100").setRequired(true))),
  new SlashCommandBuilder().setName("pb").setDescription("Open active BOM Port Battle signups"),
  new SlashCommandBuilder().setName("pb-admin").setDescription("Configure and refresh Port Battle Discord panels")
    .addSubcommand(sc=>sc.setName("setup").setDescription("Configure the Port Battle signup, roster and schedule channels")
      .addChannelOption(o=>o.setName("signup_channel").setDescription("Channel for player signup cards").setRequired(true).addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement))
      .addChannelOption(o=>o.setName("roster_channel").setDescription("Channel for confirmed roster cards").setRequired(true).addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement))
      .addChannelOption(o=>o.setName("schedule_channel").setDescription("Channel for the central Port Battle schedule").setRequired(true).addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement))
      .addRoleOption(o=>o.setName("manager_role").setDescription("Role allowed to manage Port Battles").setRequired(true))
      .addRoleOption(o=>o.setName("signup_role").setDescription("Optional role allowed to sign up").setRequired(false))
      .addRoleOption(o=>o.setName("alliance_scheduler_role").setDescription("Optional role that lets allied leaders schedule their own battles").setRequired(false)))
    .addSubcommand(sc=>sc.setName("refresh").setDescription("Rebuild all active Port Battle Discord panels now")),
  new SlashCommandBuilder().setName("play").setDescription("Play a song in your voice channel")
    .addStringOption(o=>o.setName("song").setDescription("Song name, artist, or a link").setRequired(true)),
  new SlashCommandBuilder().setName("music").setDescription("Music controls for your voice channel")
    .addSubcommand(sc=>sc.setName("controls").setDescription("Open your private music controls"))
    .addSubcommand(sc=>sc.setName("nowplaying").setDescription("Show what's playing"))
    .addSubcommand(sc=>sc.setName("queue").setDescription("Show the queue"))
    .addSubcommand(sc=>sc.setName("skip").setDescription("Skip the current song (or vote to skip)"))
    .addSubcommand(sc=>sc.setName("pause").setDescription("Pause or resume"))
    .addSubcommand(sc=>sc.setName("stop").setDescription("Stop music, clear the queue and disconnect the bot"))
    .addSubcommand(sc=>sc.setName("volume").setDescription("Set the volume").addIntegerOption(o=>o.setName("level").setDescription("0-100 (100 is full quality)").setRequired(true).setMinValue(0).setMaxValue(100))),
  new SlashCommandBuilder().setName("music-admin").setDescription("Open music administration"),
  ...feedbackCommands,
  ...membershipCommands,
  ...recruitmentCommands,
  ...banterCommands,
  ...compendiumCommands,
  ...secretSantaCommands
].map(x=>x.toJSON());

async function syncCommands(){ const rest=new REST({version:"10"}).setToken(token!); await rest.put(Routes.applicationGuildCommands(clientId!,guildId!),{body:commands}); }
// A failed registration must not stop the rest of startup. Discord keeps the previous commands meanwhile.
async function registerCommands(attempt=0):Promise<void>{
  try{await syncCommands();}
  catch(error){
    const wait=Math.min(600_000,15_000*2**attempt);
    console.warn(`[commands] registration failed; retrying in ${wait/1000}s`,error);
    setTimeout(()=>void registerCommands(attempt+1),wait).unref();
  }
}
async function roomById(id:string){ return oneOrNone<RoomRow>(`SELECT * FROM music_rooms WHERE guild_id=$1 AND id=$2 AND enabled=TRUE`,[guildId,id]); }
async function ensureGuild(){ await db.query(`INSERT INTO guild_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING`,[guildId]); }
const userVoiceKey=(userId:string)=>`music:user-voice:${userId}`;
const voiceChannelKey=(channelId:string)=>`music:voice-channel:${channelId}`;
const voiceRoomKey=(channelId:string)=>`music:voice-room:${channelId}`;
async function cacheVoiceChannel(channel:any){
  if(!channel?.id)return;
  await redis.set(voiceChannelKey(String(channel.id)),JSON.stringify({id:String(channel.id),name:channel.name??"Voice channel",bitrate:Number(channel.bitrate??0)||null,type:channel.type??2,updatedAt:Date.now()}),"EX",6*3600);
}
async function roomByVoice(voiceChannelId:string){return oneOrNone<RoomRow>(`SELECT * FROM music_rooms WHERE guild_id=$1 AND voice_channel_id=$2 AND enabled=TRUE LIMIT 1`,[guildId,voiceChannelId]);}
async function ensureVoiceRoom(voiceChannelId:string):Promise<RoomRow>{
  const existing=await roomByVoice(voiceChannelId);if(existing){await redis.set(voiceRoomKey(voiceChannelId),existing.id,"EX",24*3600);diagDebug("music-session","reusing voice session",{roomId:existing.id,voiceChannelId});return existing;}
  await ensureGuild();
  const guild=client.guilds.cache.get(guildId!);const channel=guild?.channels.cache.get(voiceChannelId)??await guild?.channels.fetch(voiceChannelId).catch(()=>null);
  if(!channel?.isVoiceBased())throw new Error("Join a Discord voice channel before using music.");
  await cacheVoiceChannel(channel);
  const id=randomUUID();
  try{
    await db.query(`INSERT INTO music_rooms(id,guild_id,name,text_channel_id,voice_channel_id,autoplay,delete_requests,default_filter,enabled) VALUES($1,$2,$3,$4,$5,$6,TRUE,'flat',TRUE)`,[id,guildId,String(channel.name??"Voice session").slice(0,80),voiceChannelId,voiceChannelId,false]);
  }catch(err:any){if(!["23505","ER_DUP_ENTRY"].includes(String(err?.code)))throw err;}
  const room=await roomByVoice(voiceChannelId);if(!room)throw new Error("Unable to establish a music session for this voice channel");
  await redis.set(voiceRoomKey(voiceChannelId),room.id,"EX",24*3600);
  diag("music-session","created voice session",{roomId:room.id,voiceChannelId,voiceChannelName:channel.name});return room;
}
async function guildLocale(){const s=await oneOrNone<{default_language:string}>(`SELECT default_language FROM guild_settings WHERE guild_id=$1`,[guildId]);return s?.default_language??"en-US";}
async function userLocale(userId:string,room?:RoomRow|null){const p=await oneOrNone<{language:string|null}>(`SELECT language FROM user_music_preferences WHERE guild_id=$1 AND user_id=$2`,[guildId,userId]);return p?.language??room?.language??await guildLocale();}
async function beginListening(historyId:string,room:RoomRow,userId:string){
  const open=await oneOrNone(`SELECT id FROM listening_events WHERE history_id=$1 AND user_id=$2 AND left_at IS NULL LIMIT 1`,[historyId,userId]);if(open)return;
  await db.query(`INSERT INTO listening_events(id,history_id,guild_id,room_id,user_id) VALUES($1,$2,$3,$4,$5)`,[randomUUID(),historyId,guildId,room.id,userId]);
}
async function endListening(historyId:string,userId?:string){
  if(userId)await db.query(`UPDATE listening_events SET left_at=CURRENT_TIMESTAMP,listened_ms=GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP-joined_at))*1000))::BIGINT WHERE history_id=$1 AND user_id=$2 AND left_at IS NULL`,[historyId,userId]);
  else await db.query(`UPDATE listening_events SET left_at=CURRENT_TIMESTAMP,listened_ms=GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP-joined_at))*1000))::BIGINT WHERE history_id=$1 AND left_at IS NULL`,[historyId]);
}
async function snapshotListeners(room:RoomRow,historyId:string){
  const guild=client.guilds.cache.get(guildId!);const ch=guild?.channels.cache.get(room.voice_channel_id);if(!ch?.isVoiceBased())return;
  for(const member of ch.members.values())if(!member.user.bot)await beginListening(historyId,room,member.id);
}

async function claimRequestWindow(roomId:string,userId:string){
  return Boolean(await redis.set(`music:request:${roomId}:${userId}`,"1","EX",2,"NX"));
}
async function ensureVoiceQuality(channelId:string){
  if(!enforceVoiceBitrate)return;
  const guild=client.guilds.cache.get(guildId!);if(!guild)return;
  const tier=Number(guild.premiumTier??0);
  const cap=tier>=3?384000:tier===2?256000:tier===1?128000:96000;
  const target=Math.min(voiceBitrateTarget,cap);
  const channel=guild.channels.cache.get(channelId)??await guild.channels.fetch(channelId).catch(()=>null);
  if(!channel||!("bitrate" in channel)||!("setBitrate" in channel))return;
  if(Number((channel as any).bitrate)===target){void cacheVoiceChannel(channel);diagDebug("voice-quality","bitrate already at target",{voiceChannelId:channelId,targetBps:target});return;}
  try{await (channel as any).setBitrate(target,"BOM-Bot music quality target");void cacheVoiceChannel(channel);diag("voice-quality","updated voice bitrate",{voiceChannelId:channelId,targetBps:target});}
  catch(err:any){diagWarn("voice-quality","unable to update voice bitrate",{voiceChannelId:channelId,targetBps:target,error:err?.message??String(err)});}
}

async function submit(room:RoomRow, query:string, requesterId:string, traceId?:string,opts:{origin?:QueueItem["source"];surface?:QueueItem["surface"]}={}){
  const trace=traceId??randomUUID();
  const normalized=classify(query).query;
  const item:QueueItem={requestId:randomUUID(),roomId:room.id,guildId:guildId!,voiceChannelId:room.voice_channel_id,query:normalized,originalQuery:query,requesterId,requestedAt:Date.now(),traceId:trace,source:opts.origin??"USER",surface:opts.surface??"DISCORD"};
  const state=await getRoomState(room.id);
  diag("music-route","request resolved to voice channel",{traceId:trace,requestId:item.requestId,requesterId,roomId:room.id,voiceChannelId:room.voice_channel_id,state:state.status,workerId:state.workerId??null,query:safeQuery(item.query)});
  if(state.status==="IDLE"||state.status==="ERROR"||!state.workerId){
    // A recovered queue may still have pending requests even though its worker is idle.
    // Drain those first instead of silently skipping them when a new request arrives.
    if((await queueItems(room.id)).length){await enqueue(item);await checkpointRoom(guildId!,room.id);await playNext(room.id);}
    else{diag("music-queue","starting request immediately",{traceId:trace,requestId:item.requestId,roomId:room.id});await startItem(room,item);}
  }else{
    await enqueue(item);await checkpointRoom(guildId!,room.id);
    diag("music-queue","queued behind active playback",{traceId:trace,requestId:item.requestId,roomId:room.id,workerId:state.workerId});
  }
  await audit(guildId!,requesterId,"music.queue",{roomId:room.id,requestId:item.requestId,query:safeQuery(item.query)});
  await refreshPanel(room);
}
/** One-press playlists. Returns the sentence to show the person who pressed it. */
async function playPreset(room:RoomRow,presetId:string,userId:string,surface:QueueItem["surface"]){
  const preset=musicPreset(presetId);if(!preset)return "That playlist no longer exists.";
  const [state,queued]=await Promise.all([getRoomState(room.id),queueItems(room.id)]),idle=(!state.workerId||["IDLE","ERROR"].includes(String(state.status)))&&!queued.length;
  if(!await userMusicPermission(userId,"USE_MUSIC"))return "You do not have permission to use music in this server.";
  const ownsAll=(!state.requesterId||state.requesterId===userId)&&queued.every(q=>q.requesterId===userId);
  if(!idle&&!ownsAll&&!await canControlRoom(room,userId))return "Only a DJ can replace the queue while others are listening.";
  if(String(room.preferred_worker_id??"")==="8"&&await oneOrNone(`SELECT 1 FROM bom_radio_settings WHERE guild_id=$1 AND enabled AND voice_channel_id=$2`,[guildId,room.voice_channel_id]))return "BOM Radio owns this channel. Join another voice channel to start the playlist.";
  if(!await redis.set(`music:room:${room.id}:preset`,"1","EX",6,"NX"))return "That playlist is already starting.";
  const count=await startPreset({state:getRoomState,replaceQueue,playNext:id=>playNext(id),skip:(workerId,roomId,expectedRequestId)=>publishWorkerCommand(workerId,{type:"SKIP",roomId,guildId:guildId!,expectedRequestId}),forgetSkipTarget:async id=>{await redis.del(`music:room:${id}:skip-to`);}},preset,room,guildId!,userId,surface);
  await checkpointRoom(guildId!,room.id);await audit(guildId!,userId,"music.preset",{roomId:room.id,preset:preset.id,replaced:queued.length});await refreshPanel(room);
  return `**${preset.label}** is on: ${count} songs in ${room.name}${queued.length?`, replacing ${queued.length} queued`:""}.`;
}
/** Songs that wait while no music bot is free. */
async function waitingQueue(roomId:string){return (await queueItems(roomId)).length>0;}
/** Stops the music and empties the queue. The worker's STOPPED event does the rest, unless no worker has the room. */
async function stopRoom(room:RoomRow,workerId?:string){
  if(workerId)return void await publishWorkerCommand(workerId,{type:"STOP",roomId:room.id,guildId:guildId!});
  await redis.del(keys.roomQueue(room.id));await setRoomState(room.id,{status:"IDLE",updatedAt:Date.now()});await checkpointRoom(guildId!,room.id);await refreshPanel(room);
}
async function startItem(room:RoomRow,item:QueueItem){
  await musicTrace(room.id,'PLAY_REQUESTED',{requestId:item.requestId,origin:item.source});
  const startedAt=Date.now();
  diag("worker-lease","requesting worker",{traceId:item.traceId,requestId:item.requestId,roomId:room.id,voiceChannelId:room.voice_channel_id,preferredWorkerId:room.preferred_worker_id??null});
  let workerId:string;
  try{workerId=await allocateWorker(room.id,room.preferred_worker_id,item.traceId,room.voice_channel_id);}
  catch(err:any){diagWarn("worker-lease","allocation failed",{traceId:item.traceId,requestId:item.requestId,roomId:room.id,error:err?.message??String(err),elapsedMs:Date.now()-startedAt});throw err;}
  const leasedAt=Date.now(),settings=await roomFeatureSettings(guildId!,room.id);
  await setRoomState(room.id,{status:"BUFFERING",workerId,track:item.trackInfo,position:item.startPositionMs??0,updatedAt:leasedAt,requesterId:item.requesterId,requestId:item.requestId,origin:item.source,surface:item.surface,originalQuery:item.originalQuery??item.query});
  await publishWorkerCommand(workerId,{type:"PLAY",roomId:room.id,guildId:guildId!,voiceChannelId:room.voice_channel_id,query:item.query,encoded:item.encoded,trackInfo:item.trackInfo,requesterId:item.requesterId,requestId:item.requestId,traceId:item.traceId,startPositionMs:item.startPositionMs,transitionMode:settings.transitionMode,transitionMs:settings.transitionMs,origin:item.source,surface:item.surface,originalQuery:item.originalQuery??item.query});
  const dispatchMs=Date.now()-startedAt;void metric(guildId!,"controller_dispatch_ms",dispatchMs,{traceId:item.traceId,requestId:item.requestId,workerId,roomId:room.id,leaseMs:leasedAt-startedAt});
  diag("voice-route","PLAY dispatched to worker",{traceId:item.traceId,requestId:item.requestId,workerId,roomId:room.id,voiceChannelId:room.voice_channel_id,query:safeQuery(item.query),leaseMs:leasedAt-startedAt,dispatchMs});
}
async function playNext(roomId:string,preferredRequestId?:string){
  const room=await roomById(roomId); if(!room)return;
  if(String(room.preferred_worker_id??'')==='8'){
    const conf=await oneOrNone<any>(`SELECT stream_url,voice_channel_id,enabled FROM bom_radio_settings WHERE guild_id=$1`,[guildId]);
    if(conf?.enabled&&String(conf.voice_channel_id)===String(room.voice_channel_id)&&conf.stream_url){
      // Do not enqueue duplicate streams; restart the live station on completion.
      const item:QueueItem={requestId:randomUUID(),roomId:room.id,guildId:guildId!,voiceChannelId:room.voice_channel_id,query:String(conf.stream_url),requesterId:'BOM Radio',requestedAt:Date.now(),traceId:`radio-restart:${randomUUID()}`,source:'RADIO',surface:'SYSTEM',originalQuery:String(conf.stream_url)};
      try{await startItem(room,item);return;}catch(err){console.warn('[bom-radio] station restart deferred',err);}
    }
  }
  const next=(preferredRequestId?await dequeueByRequestId(roomId,preferredRequestId):null)??await dequeue(roomId);
  if(next){await checkpointRoom(guildId!,roomId);try{await startItem(room,next);}catch(err:any){await requeueFirst(next);await checkpointRoom(guildId!,roomId);await setRoomState(roomId,{status:"ERROR",error:err?.message??"No worker is available",updatedAt:Date.now()});await refreshPanel(room);}return;}
  // An exhausted user queue is terminal. Only the dedicated station above
  // may restart itself; legacy autoplay/radio settings must not refill it.
  const old=await getRoomState(roomId);
  await setRoomState(roomId,{status:"IDLE",updatedAt:Date.now()}); if(old.workerId)await publishWorkerCommand(old.workerId,{type:"LEAVE",roomId,guildId:guildId!}).catch(()=>{}); await releaseWorker(roomId,old.workerId); await refreshPanel(room);
}

const brandingColorCache=new Map<string,{value:number;expires:number}>();
async function workerAccent(workerId?:string){
  if(!workerId)return 0xD6A83A;const cached=brandingColorCache.get(workerId);if(cached&&cached.expires>Date.now())return cached.value;
  const defaults:Record<string,string>={"1":"#9B4DFF","2":"#ED4245","3":"#F47B20","4":"#F1C40F","5":"#57F287","6":"#3498DB","7":"#F2F3F5","8":"#232428"};
  const row=await oneOrNone<any>(`SELECT color_hex FROM worker_branding WHERE guild_id=$1 AND worker_id=$2`,[guildId,Number(workerId)]).catch(()=>null);const hex=String(row?.color_hex??defaults[workerId]??"#D6A83A").replace(/^#/,"");const value=/^[0-9a-f]{6}$/i.test(hex)?parseInt(hex,16):0xD6A83A;brandingColorCache.set(workerId,{value,expires:Date.now()+300_000});return value;
}
function currentLyricLine(lyrics:any,position:number){const lines=Array.isArray(lyrics?.lines)?lyrics.lines:[];let current="";for(const l of lines){const t=Number(l?.timestamp??l?.time??0);if(t<=position)current=String(l?.line??l?.text??"");else break;}return current||null;}
const roomPanelQueues=new Map<string,Promise<void>>();
let botsChannelCache:{id:string|null;until:number}|null=null;
async function getBotsChannelId():Promise<string|null>{
  if(botsChannelCache&&botsChannelCache.until>Date.now())return botsChannelCache.id;
  const row=await oneOrNone<any>('SELECT member_console_channel_id FROM membership_settings WHERE guild_id=$1',[guildId]).catch(()=>null);
  const id=row?.member_console_channel_id?String(row.member_console_channel_id):null;
  botsChannelCache={id,until:Date.now()+15_000};
  return id;
}
function refreshPanel(room:RoomRow,repost=false){const previous=roomPanelQueues.get(room.id)??Promise.resolve();const run=previous.catch(()=>{}).then(async()=>{const current=await roomById(room.id);if(current)await refreshPanelNow(current,repost);});roomPanelQueues.set(room.id,run);void run.finally(()=>{if(roomPanelQueues.get(room.id)===run)roomPanelQueues.delete(room.id);}).catch(()=>{});return run;}
async function refreshPanelNow(room:RoomRow,repost=false){
  try{
    const botsId=await getBotsChannelId();
    if(botsId&&room.text_channel_id===room.voice_channel_id){await db.query('UPDATE music_rooms SET text_channel_id=$2 WHERE id=$1',[room.id,botsId]);room.text_channel_id=botsId;}
    const channel=await client.channels.fetch(room.text_channel_id);if(!channel?.isTextBased()||!channel.isSendable()||!("messages" in channel))return;
    const [state,queue,metadataRaw,lyricsRaw]=await Promise.all([getRoomState(room.id),queueItems(room.id),redis.get(`music:room:${room.id}:metadata`),redis.get(`music:room:${room.id}:lyrics`)]);const locale=room.language??await guildLocale();const metadata=metadataRaw?JSON.parse(metadataRaw):null,lyrics=lyricsRaw?JSON.parse(lyricsRaw):null;
    if(!state.track||['IDLE','STOPPED'].includes(String(state.status))){
      if(room.controller_message_id){const old=await channel.messages.fetch(room.controller_message_id).catch((e:any)=>{if(Number(e.code)!==10008)throw e;return null;});if(old)await old.delete();await db.query('UPDATE music_rooms SET controller_message_id=NULL WHERE id=$1',[room.id]);room.controller_message_id=null;}
      return;
    }
    const visualizerUrl=state.track?`${process.env.PUBLIC_DASHBOARD_URL??"https://dashboard.bandofmisfits.org"}/music/visualizers/worker-${String(state.workerId??"1")}.gif?v=1`:undefined;
    const opts={visualizerUrl,accentColor:await workerAccent(state.workerId),requesterId:state.requesterId,next:queue[0]??null,upNext:queue.slice(0,3),currentLyric:currentLyricLine(lyrics,Number(state.position??0)),mediaEnabled:true};
    const payload=publicRoomPanel(room,state,queue.length,metadata,locale,opts);
    const fallback=publicRoomPanel(room,state,queue.length,metadata,locale,{...opts,visualizerUrl:undefined,mediaEnabled:false});
    const editExisting=async()=>{if(!room.controller_message_id||repost)return false;let m:any;try{m=await channel.messages.fetch(room.controller_message_id);}catch(err:any){if(Number(err.code)===10008)return false;throw err;}if(samePBPanel(m,payload))return true;try{await m.edit({...payload,content:null,embeds:[]});}catch(err:any){if(Number(err.code)!==50035)throw err;diagWarn("discord-player","media render rejected; using text-safe fallback",{roomId:room.id,error:err.message});await m.edit({...fallback,content:null,embeds:[]});}return true;};
    if(await editExisting())return;
    if(room.controller_message_id&&repost){try{const old=await channel.messages.fetch(room.controller_message_id);if(old.pinned)await old.unpin("Repositioning BOM-Bot music player").catch(()=>{});await old.delete();}catch{}}
    let m:any;try{m=await channel.send(payload);}catch(err){diagWarn("discord-player","initial media render rejected; using text-safe fallback",{roomId:room.id,error:(err as any)?.message??String(err)});m=await channel.send(fallback);}await db.query(`UPDATE music_rooms SET controller_message_id=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$1`,[room.id,m.id]);room.controller_message_id=m.id;
  }catch(err){console.error("player refresh failed",err);}
}
async function deleteTrackAnnouncement(room:RoomRow){
  const id=await redis.get(`music:room:${room.id}:announcement`);if(!id)return;try{const channel=await client.channels.fetch(room.text_channel_id);if(channel?.isTextBased()&&"messages" in channel){const m=await channel.messages.fetch(id).catch(()=>null);if(m)await m.delete().catch(()=>{});}}catch{}await redis.del(`music:room:${room.id}:announcement`);
}
async function postTrackAnnouncement(room:RoomRow,_track:any,_requesterId:string,_metadata:any=null,_positionMs=0){await deleteTrackAnnouncement(room);await refreshPanel(room);}
async function refreshTrackAnnouncement(room:RoomRow,_track:any,_requesterId:string,_metadata:any,_positionMs=0){await refreshPanel(room);}



async function openPrivate(interaction:any, room:RoomRow, note?:string){
  const mapKey=keys.ephemeralUserRoom(interaction.user.id,room.id); const previous=await redis.get(mapKey); if(previous)await expireEphemeralNow(previous);
  const state=await getRoomState(room.id); const locale=await userLocale(interaction.user.id,room); const sent=await sendEphemeral(interaction,privatePanel(room,state,note,locale,{upNext:(await queueItems(room.id)).slice(0,3),queued:(await queueItems(room.id)).length}));
  if(!sent)return;
  const id=await trackEphemeral(clientId!,sent.token,sent.messageId,undefined,{kind:"private",roomId:room.id,locale,userId:interaction.user.id});
  await redis.set(mapKey,id,"PX",16*60_000);
}
async function renewPrivate(interaction:any,roomId:string){
  const id=await redis.get(keys.ephemeralUserRoom(interaction.user.id,roomId)); if(!id)return null;
  const rec=await getEphemeral(id); if(!rec)return null;
  if(interaction.message?.id&&rec.messageId===interaction.message.id){await renewEphemeral(id,interaction.token);return id;}
  // Modal submissions do not expose the source message. The button that opened
  // the modal already refreshed the source token, so only renew its deadline.
  if(interaction.isModalSubmit?.()){await renewEphemeral(id);return id;}
  return null;
}

async function chooseRoomForUser(interaction:any):Promise<RoomRow|null>{
  if(interaction.guildId!==guildId)return null;
  const voice=interaction.member?.voice?.channelId;
  if(!voice)return null;
  return ensureVoiceRoom(String(voice));
}

// Permission rules change rarely; caching them for 30 seconds keeps every button
// press from waiting on a database round trip.
const musicRuleCache=new Map<string,{at:number;rows:Promise<{role_id:string;allowed:boolean}[]>}>();
function musicPermissionRules(permission:string){
  const hit=musicRuleCache.get(permission);
  if(hit&&Date.now()-hit.at<30_000)return hit.rows;
  const rows=many<{role_id:string;allowed:boolean}>(`SELECT role_id,allowed FROM music_permission_rules WHERE guild_id=$1 AND permission=$2`,[guildId,permission]);
  musicRuleCache.set(permission,{at:Date.now(),rows});
  rows.catch(()=>musicRuleCache.delete(permission));
  return rows;
}
async function rolePermission(roles:string[],manageGuild:boolean,permission:MusicPermission){
  if(manageGuild)return true;
  const rules=await musicPermissionRules(permission);
  let allowed=permission==="USE_MUSIC" && rules.length===0;
  for(const rule of rules)if(roles.includes(String(rule.role_id))){if(!rule.allowed)return false;allowed=true;}
  return allowed;
}
async function hasMusicPermission(interaction:any,permission:MusicPermission){
  if(!interaction.guildId)return false;
  const member=interaction.member;const roles=[...(member?.roles?.cache?.keys?.()??(Array.isArray(member?.roles)?member.roles:[]))].map(String);
  return rolePermission(roles,!!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild),permission);
}
async function messageMusicPermission(message:any,permission:MusicPermission){
  if(!message.guildId||!message.member)return false;
  const roles=[...message.member.roles.cache.keys()].map(String);
  return rolePermission(roles,message.member.permissions.has(PermissionFlagsBits.ManageGuild),permission);
}
async function userMusicPermission(userId:string,permission:MusicPermission){
  const guild=client.guilds.cache.get(guildId!);if(!guild)return false;const member=guild.members.cache.get(userId)??await guild.members.fetch(userId).catch(()=>null);if(!member)return false;
  return rolePermission([...member.roles.cache.keys()].map(String),member.permissions.has(PermissionFlagsBits.ManageGuild),permission);
}
// Pause/stop/volume: DJs and music managers always; anyone else when they are
// the only person listening (no one to annoy).
async function canControlRoom(room:RoomRow,userId:string){
  if(await userMusicPermission(userId,"MANAGE_MUSIC")||await userMusicPermission(userId,"DJ"))return true;
  if(!await userMusicPermission(userId,"USE_MUSIC"))return false;
  const vc=client.guilds.cache.get(guildId!)?.channels.cache.get(room.voice_channel_id);
  const humans=vc?.isVoiceBased()?[...vc.members.values()].filter(m=>!m.user.bot):[];
  return humans.length<=1&&humans.some(m=>m.id===userId);
}
async function handleMusicCommand(interaction:any){
  const sub=interaction.commandName==="play"?"play":interaction.options.getSubcommand(false)??"controls";
  // Acknowledge straight away so Discord never shows "application did not respond"
  // while we look up the voice channel, permissions and queue.
  await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral|MessageFlags.IsComponentsV2});
  const room=await chooseRoomForUser(interaction);
  if(!room)return void await ephem(interaction,simpleEphemeral("Music","Join a voice channel first, then try again. A free music bot will join you."));
  if(!await hasMusicPermission(interaction,"USE_MUSIC"))return void await ephem(interaction,simpleEphemeral("Permission denied","You don't have permission to use music in this server."));
  if(sub==="controls")return void await openPrivate(interaction,room);
  const state=await getRoomState(room.id),uid=interaction.user.id;
  if(sub==="play"){
    const query=String(interaction.options.getString("song",true)).trim();
    if(!query)return void await ephem(interaction,simpleEphemeral("Music","Tell me what to play."));
    if(!await claimRequestWindow(room.id,uid))return void await ephem(interaction,simpleEphemeral("Slow down","Wait a moment before adding another song."));
    try{
      const busy=Boolean(state.workerId)&&!["IDLE","ERROR"].includes(String(state.status));
      await submit(room,query,uid,undefined,{surface:"DISCORD"});
      const pos=busy?(await queueItems(room.id)).length:0;
      return void await ephem(interaction,simpleEphemeral(busy?"Added to the queue":"Starting now",busy?`**${query.slice(0,100)}** is number ${pos} in ${room.name}.`:`**${query.slice(0,100)}** is starting in ${room.name}.`));
    }catch(err:any){return void await ephem(interaction,simpleEphemeral("Couldn't play that",String(err?.message??err).slice(0,300)));}
  }
  if(sub==="nowplaying"){
    const q=await queueItems(room.id);
    return void await ephem(interaction,{...publicRoomPanel(room,state,q.length,null,"en-US",{next:q[0],upNext:q.slice(0,3)}),flags:MessageFlags.Ephemeral|MessageFlags.IsComponentsV2});
  }
  if(sub==="queue")return void await ephem(interaction,queuePanel(room,await queueItems(room.id)));
  if(sub==="stop"&&(state.workerId||await waitingQueue(room.id))){
    if(!await canControlRoom(room,uid))return void await ephem(interaction,simpleEphemeral("Not allowed","Only a DJ can do that while others are listening."));
    await stopRoom(room,state.workerId);
    return void await ephem(interaction,simpleEphemeral("Music","Stopped and cleared the queue."));
  }
  if(!state.workerId)return void await ephem(interaction,simpleEphemeral("Music","Nothing is playing in your voice channel."));
  if(sub==="skip")return void await ephem(interaction,simpleEphemeral("Skip",await requestSkip(room,state,uid)));
  if(!await canControlRoom(room,uid))return void await ephem(interaction,simpleEphemeral("Not allowed","Only a DJ can do that while others are listening."));
  if(sub==="pause"){
    const resume=state.status==="PAUSED";
    await publishWorkerCommand(state.workerId,{type:resume?"RESUME":"PAUSE",roomId:room.id,guildId:guildId!});
    return void await ephem(interaction,simpleEphemeral("Music",resume?"Resumed.":"Paused."));
  }
  if(sub==="volume"){
    const level=Math.max(0,Math.min(100,Number(interaction.options.getInteger("level",true))));
    await publishWorkerCommand(state.workerId,{type:"VOLUME",roomId:room.id,guildId:guildId!,volume:level});
    return void await ephem(interaction,simpleEphemeral("Volume",`Volume set to ${level}.`));
  }
}
async function requestSkip(room:RoomRow,state:any,userId:string){
  if(!state.workerId)return "Nothing is playing.";
  const guild=client.guilds.cache.get(guildId!),vc=guild?.channels.cache.get(room.voice_channel_id);const members=vc?.isVoiceBased()?[...vc.members.values()].filter(m=>!m.user.bot):[];
  if(await userMusicPermission(userId,"FORCE_SKIP")){await publishWorkerCommand(state.workerId,{type:"SKIP",roomId:room.id,guildId:guildId!});return "Track skipped by an authorized DJ.";}
  if(!await userMusicPermission(userId,"USE_MUSIC"))return "You do not have permission to control music in this server.";
  const guildSkip=room.skip_mode?null:await oneOrNone<{skip_mode:string}>(`SELECT skip_mode FROM guild_settings WHERE guild_id=$1`,[guildId]);
  const mode=SkipMode.catch("MAJORITY").parse(room.skip_mode??guildSkip?.skip_mode??"MAJORITY");
  if(mode==="NO_SKIP")return "Skipping is disabled for this room.";
  if(mode==="DJ_REQUESTER"){
    if(state.requesterId===userId||await userMusicPermission(userId,"DJ")){await publishWorkerCommand(state.workerId,{type:"SKIP",roomId:room.id,guildId:guildId!});return "Track skipped.";}
    return "Only the requester or a DJ can skip in this mode.";
  }
  if(!members.some((m:any)=>m.id===userId))return "Only listeners in the configured voice channel can vote.";
  await redis.sadd(keys.votes(room.id),userId);await redis.expire(keys.votes(room.id),600);const votes=await redis.scard(keys.votes(room.id));const n=Math.max(1,members.length);
  const needed=mode==="UNANIMOUS"?n:mode==="SUPERMAJORITY"?Math.ceil(n*2/3):Math.floor(n/2)+1;
  if(votes>=needed){await redis.del(keys.votes(room.id));await publishWorkerCommand(state.workerId,{type:"SKIP",roomId:room.id,guildId:guildId!});return `${votes}/${needed} votes. Skipping.`;}
  return `${votes}/${needed} votes received.`;
}

async function openLyrics(interaction:any,room:RoomRow,state:any,locale:string){
  if(!state.workerId)return ephem(interaction,simpleEphemeral(tr(locale,"lyrics"),tr(locale,"nothingPlaying")));
  const mapKey=keys.ephemeralLyricsUserRoom(interaction.user.id,room.id); const previous=await redis.get(mapKey); if(previous)await expireEphemeralNow(previous);
  const raw=await redis.get(`music:room:${room.id}:lyrics`); const lyrics=raw?JSON.parse(raw):null;
  if(!lyrics)await publishWorkerCommand(state.workerId,{type:"LYRICS",roomId:room.id,guildId:guildId!});
  const sent=await sendEphemeral(interaction,liveLyricsPanel(room,state,lyrics,locale));
  if(!sent)return;
  const id=await trackEphemeral(clientId!,sent.token,sent.messageId,undefined,{kind:"lyrics",roomId:room.id,locale,userId:interaction.user.id});
  await redis.sadd(keys.lyricPanels(room.id),id);await redis.expire(keys.lyricPanels(room.id),16*60);
  await redis.set(mapKey,id,"PX",16*60_000);
}
async function refreshLyricsPanels(roomId:string){
  const ids:string[]=await redis.smembers(keys.lyricPanels(roomId));if(!ids.length)return;
  const room=await roomById(roomId);if(!room)return;const state=await getRoomState(roomId);const raw=await redis.get(`music:room:${roomId}:lyrics`);const lyrics=raw?JSON.parse(raw):null;
  for(const id of ids){const rec=await getEphemeral(id);if(!rec){await redis.srem(keys.lyricPanels(roomId),id);continue;}await editEphemeral(id,liveLyricsPanel(room,state,lyrics,rec.locale??room.language??"en-US"));}
}

client.once("clientReady",()=>{
  if(!process.env.REDIS_URL)return;
  const path=new URL("../../../tools/misfit/core.mjs",import.meta.url).href;
  void import(path).then(m=>m.publishSpeakers(client,redis,guildId))
    .catch(()=>console.error("[misfit] Speaker verification unavailable. Voice translation paused."));
});
client.once("clientReady",()=>{
  if(!guildId)return;
  const path=new URL("../../../tools/misfit/channel-threads.mjs",import.meta.url).href;
  void import(path).then(async m=>{
    m.installChannelThreads(client,redis,guildId);
    const settings=await pbSettings().catch(()=>null);
    await cleanRecentThreadNotices(client,guildId,[...m.threadChannels(),settings?.signup_channel_id,settings?.roster_channel_id,settings?.schedule_channel_id]);
  })
    .catch(()=>console.error("[channel threads] Unavailable. Messages will not be translated."));
});
client.once("clientReady",()=>startCourier(client,pool,guildId!,pbDashboardUrl(),sendBotDm));
client.on("clientReady",async()=>{
  console.log(`Controller logged in as ${client.user?.tag}`); await registerCommands(); startEphemeralJanitor(); startFeedbackAutomation(client,guildId!);
  await ensureGuild();
  void ensureEventTrophyEmojis(client,guildId!);
  void applyMisfitBranding(client,guildId!).catch(error=>console.warn('[misfit-branding] Branding deferred',error));
  for(const g of client.guilds.cache.values())if(g.id!==guildId)await g.leave().catch(()=>{});
  const guild=client.guilds.cache.get(guildId!);
  const voiceQualityChannels=new Set<string>();
  if(guild){
    for(const state of guild.voiceStates.cache.values()){
      if(state.channelId&&state.member&&!state.member.user.bot){
        await redis.set(userVoiceKey(state.id),state.channelId);
        if(state.channel)await cacheVoiceChannel(state.channel);
        voiceQualityChannels.add(state.channelId);
      }
    }
  }
  // Restart safety: release stale workers and make sessions idle, but preserve
  // queued requests. Playback only resumes when someone explicitly requests music.
  // Do not automatically rejoin Discord voice during controller startup.
  for(const room of await many<RoomRow>(`SELECT * FROM music_rooms WHERE guild_id=$1 AND enabled=TRUE`,[guildId])){
    await deleteTrackAnnouncement(room);
    const state=await getRoomState(room.id);
    if(state.historyId){
      await endListening(state.historyId).catch(()=>{});
      await db.query(`UPDATE track_history SET ended_at=COALESCE(ended_at,CURRENT_TIMESTAMP),end_reason=COALESCE(end_reason,'BOT_RESTART') WHERE id=$1`,[state.historyId]).catch(()=>{});
    }
    // Existing Redis queue is authoritative; restore the snapshot only when empty.
    const pending=await queueItems(room.id);
    if(!pending.length){const snapshot=await oneOrNone<any>(`SELECT queue_json FROM queue_snapshots WHERE room_id=$1`,[room.id]).catch(()=>null);
      let queued:any[]=snapshot?.queue_json??[];if(typeof queued==='string')try{queued=JSON.parse(queued);}catch{queued=[];}
      if(Array.isArray(queued))await enqueueAll(room.id,queued.filter((q:any)=>q?.requestId&&q?.query)).catch(()=>{});}
    await redis.del(keys.votes(room.id),`music:room:${room.id}:lyrics`,`music:room:${room.id}:metadata`).catch(()=>{});
    if(state.workerId){
      await publishWorkerCommand(state.workerId,{type:"LEAVE",roomId:room.id,guildId:guildId!}).catch(()=>{});
      await releaseWorker(room.id,state.workerId).catch(()=>{});
    }
    await setRoomState(room.id,{status:"IDLE",updatedAt:Date.now()});
    void refreshPanel(room);
  }
  for(const channelId of voiceQualityChannels)void ensureVoiceQuality(channelId);
});

client.on("guildCreate",g=>{if(g.id!==guildId)void g.leave().catch(()=>{});else void ensureGuild();});

let pbIndexMoveTimer:NodeJS.Timeout|undefined;
let pbStickyMoveTimer:NodeJS.Timeout|undefined;
client.on('messageCreate',async message=>{
 notifyEventMessage(client,message);
 if(message.guildId!==guildId||message.system)return;
 try{
  if(!pbOperations.isStickyMessage(message)){
   const stickyChans=await pbOperations.stickyChannels();
   if(stickyChans.includes(String(message.channelId))){
    if(pbStickyMoveTimer)clearTimeout(pbStickyMoveTimer);
    pbStickyMoveTimer=setTimeout(()=>void pbOperations.syncStickyPrompts().catch(e=>console.warn('[pb-sticky] reposition failed',e)),2000);
   }
  }
  if(message.author.id===client.user?.id)return;
  const cfg=await pbSettings();if(!cfg?.enabled||![cfg.signup_channel_id,cfg.roster_channel_id].includes(message.channelId))return;
  if(pbIndexMoveTimer)clearTimeout(pbIndexMoveTimer);
  pbIndexMoveTimer=setTimeout(()=>void syncPortBattleDiscord(true).catch(e=>console.warn('[port-battle] index move failed',e)),1800);
 }catch(e){console.warn('[port-battle] index message hook failed',e);}
});
async function requestPBRepairAfterDeletion(message:any){
 if(message.guildId!==guildId||pbSyncPromise)return;
 const id=String(message.id),cfg=await pbSettings();if(!cfg)return;
 const battle=await oneOrNone<any>("SELECT id FROM pb_battles WHERE guild_id=$1 AND status IN('OPEN','CLOSED') AND (discord_signup_message_id=$2 OR discord_roster_message_id=$2)",[guildId,id]);
 let schedules:any=cfg.schedule_message_ids??[];if(typeof schedules==='string')try{schedules=JSON.parse(schedules);}catch{schedules=[];}
 const index=[cfg.signup_index_message_id,cfg.roster_index_message_id,cfg.schedule_message_id,...schedules].includes(id);
 if(!battle&&!index)return;
 if(pbIndexMoveTimer)clearTimeout(pbIndexMoveTimer);pbIndexMoveTimer=setTimeout(()=>void syncPortBattleDiscord(true).catch(e=>console.warn('[pb] deleted panel repair failed',e)),1700);
}
client.on('messageDelete',message=>{void requestPBRepairAfterDeletion(message).catch(console.error);});
client.on('messageDeleteBulk',messages=>{for(const message of messages.values())void requestPBRepairAfterDeletion(message).catch(console.error);});
client.on("messageCreate",async message=>{try{await maybeWikiConversationReply(message);}catch(err){console.warn("[wiki] conversation listener failed",err);}});

client.on("messageCreate",async message=>{
  if(message.author.bot||message.guildId!==guildId||!message.member)return;
  const voiceChannelId=message.member.voice.channelId;
  const botsId=await getBotsChannelId();
  const isBotsChannel=Boolean(botsId&&String(message.channelId)===botsId);
  const isVoiceTextChannel=Boolean(voiceChannelId&&String(message.channelId)===String(voiceChannelId));
  if(!isBotsChannel&&!isVoiceTextChannel)return;

  const firstAttachment=message.attachments.first();
  const botId=client.user?.id??"";
  const mentionsBot=Boolean(botId&&(message.mentions?.users?.has?.(botId)||message.content.includes(`<@${botId}>`)||message.content.includes(`<@!${botId}>`)));
  const parsed=parseMusicMessageRequest({
    content:message.content,
    attachmentUrl:firstAttachment?.url??null,
    attachmentContentType:firstAttachment?.contentType??null,
    isBotsChannel,
    isVoiceTextChannel,
    mentionsBot,
  });
  if(!parsed)return;

  if(isBotsChannel){
    markHandledMusicMessage(message.id);
    cancelPendingConsoleMove();
  }
  if(!await messageMusicPermission(message,"USE_MUSIC"))return;
  if(!voiceChannelId){
    const notice=await message.reply({content:"Join a voice channel first, then drop your song or playlist here!",allowedMentions:{repliedUser:false}}).catch(()=>null);
    if(notice)setTimeout(()=>void notice.delete().catch(()=>{}),6000);
    if(isBotsChannel&&message.deletable)setTimeout(()=>void message.delete().catch(()=>{}),6000);
    return;
  }

  const queryToSubmit=parsed.isPlaylistRequest&&!/^https?:\/\//i.test(parsed.query)
    ? `playlist:${parsed.query}`
    : parsed.query;

  try{
    void ensureVoiceQuality(String(voiceChannelId));
    const room=await ensureVoiceRoom(String(voiceChannelId));
    if(!await claimRequestWindow(room.id,message.author.id))return;
    await submit(room,queryToSubmit,message.author.id);
    await message.react("🎵").catch(()=>{});
    if((isBotsChannel||room.delete_requests)&&message.deletable)setTimeout(()=>void message.delete().catch(()=>{}),1400);
  }catch(err:any){
    const reply=await message.reply({content:`Could not queue that request: ${err.message}`,allowedMentions:{repliedUser:false}}).catch(()=>null);
    if(reply)setTimeout(()=>void reply.delete().catch(()=>{}),8000);
    if(isBotsChannel&&message.deletable)setTimeout(()=>void message.delete().catch(()=>{}),8000);
  }
});

// When everyone leaves a voice channel, stop its music after two minutes so the
// bot isn't playing to nobody and is free for another channel.
const emptyRoomTimers=new Map<string,NodeJS.Timeout>();
const humansIn=(channelId:string)=>{const vc=client.guilds.cache.get(guildId!)?.channels.cache.get(channelId);return vc?.isVoiceBased()?[...vc.members.values()].filter(m=>!m.user.bot).length:0;};
function cancelEmptyRoomStop(channelId:string){const t=emptyRoomTimers.get(channelId);if(t){clearTimeout(t);emptyRoomTimers.delete(channelId);}}
async function scheduleEmptyRoomStop(channelId:string){
  if(humansIn(channelId)>0||emptyRoomTimers.has(channelId))return;
  const room=await roomByVoice(channelId);if(!room)return;
  if(!(await getRoomState(room.id)).workerId)return;
  const t=setTimeout(()=>{emptyRoomTimers.delete(channelId);void (async()=>{
    if(humansIn(channelId)>0)return;
    const state=await getRoomState(room.id);if(!state.workerId)return;
    diag("music-session","voice channel empty; stopping music",{roomId:room.id,voiceChannelId:channelId});
    await publishWorkerCommand(state.workerId,{type:"STOP",roomId:room.id,guildId:guildId!});
  })().catch(err=>console.warn("[music] empty-room stop failed",err));},120_000);
  t.unref?.();emptyRoomTimers.set(channelId,t);
}
client.on("voiceStateUpdate",async(oldState,newState)=>{
  try{
    if(oldState.member?.user.bot||newState.member?.user.bot)return;const userId=newState.id;if(newState.guild.id!==guildId)return;
    if(newState.channelId){
      await redis.set(userVoiceKey(userId),newState.channelId);
      if(newState.channel)await cacheVoiceChannel(newState.channel);
      // Configure the channel before the user presses Play. Editing bitrate while
      // a worker is joining can briefly renegotiate voice and sound like a mic cut-out.
      if(oldState.channelId!==newState.channelId)void ensureVoiceQuality(newState.channelId);
    }else await redis.del(userVoiceKey(userId));
    if(oldState.channelId!==newState.channelId)diagDebug("voice-state",newState.channelId?"member joined or moved voice channel":"member left voice",{userId,fromChannelId:oldState.channelId??null,toChannelId:newState.channelId??null});
    if(oldState.channelId&&oldState.channelId!==newState.channelId){const room=await roomByVoice(oldState.channelId);if(room){const state=await getRoomState(room.id);if(state.historyId)await endListening(state.historyId,userId);}}
    if(oldState.channelId&&oldState.channelId!==newState.channelId)void scheduleEmptyRoomStop(oldState.channelId);
    if(newState.channelId&&oldState.channelId!==newState.channelId)cancelEmptyRoomStop(newState.channelId);
    if(newState.channelId&&oldState.channelId!==newState.channelId){const room=await roomByVoice(newState.channelId);if(room){const state=await getRoomState(room.id);if(state.historyId&&state.status!=="IDLE")await beginListening(state.historyId,room,userId);}}
  }catch(err){console.warn("voice listener tracking failed",err);}
});

client.on("interactionCreate",async interaction=>{
  const pbLang=pbLanguages.route(interaction);
  try{
    if(interaction.isMessageContextMenuCommand()&&interaction.commandName==="Translate"){
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const path=new URL("../../../tools/misfit/reactions.mjs",import.meta.url).href;
      const {translateMessage}=await import(path);
      await translateMessage(interaction,redis);
      return;
    }
    if(interaction.isStringSelectMenu()&&interaction.customId.startsWith("misfit:lang:")){
      await interaction.deferUpdate();
      const path=new URL("../../../tools/misfit/reactions.mjs",import.meta.url).href;
      const {chooseLanguage}=await import(path);
      await chooseLanguage(interaction,redis);
      return;
    }
    if(await pbOperations.interaction(interaction))return;
    // Signing up is always by role in one pop-up. 1-Click (old posts) and "Sign Up for ALL" open it straight away;
    // the old preferred-ships buttons just explain the change.
    const cid=String((interaction as any).customId??'');
    const dmSafeFlags=(extra=0)=>interaction.guildId?(MessageFlags.Ephemeral|extra):extra;
    if(interaction.isButton()&&/^pb:(auto|all):/.test(interaction.customId)){const [,action,id]=interaction.customId.split(':');let focus=id;if(action==='all'){const list=await wosbApi('/port-battles',interaction.user.id).catch(()=>[]);focus=(Array.isArray(list)?list:[]).filter((b:any)=>b.status==='OPEN').sort((a:any,b:any)=>String(a.starts_at??'').localeCompare(String(b.starts_at??'')))[0]?.id;if(!focus)return void await interaction.reply({content:'There are no open port battles right now.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})});}return void await pbOpenForm(interaction,focus!);}
    if(interaction.isRepliable()&&'customId' in interaction&&String((interaction as any).customId).startsWith('pbprefs'))return void await interaction.reply({content:'Saved ships per rate are gone. You now choose your roles each time you sign up: press **Sign up** on a battle.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
    const allowDm=!interaction.guildId&&(cid.startsWith('pb:')||cid.startsWith('ss:')||cid.startsWith('donate:'));
    if(interaction.guildId!==guildId&&!allowDm)return;
    if(interaction.isStringSelectMenu()&&cid.startsWith('courier:claim:'))return void await pickUp(interaction,wosbApi,pbDashboardUrl());
    if(await handleDonation(interaction,client,guildId,pbDashboardUrl()))return;
    if(await handleAllianceInteraction(interaction))return;
    if(await handleReplayReview(interaction,redis as any,pbDashboardUrl()))return;
    if(await handleEventDonationRequests(interaction))return;
    if(await handleEventDonations(interaction,redis))return;
    if(await handleSecretSantaInteraction(interaction,client))return;
    if(await handleWinterEventInteraction(interaction,async(path:string,uid:string,init?:RequestInit)=>{const base=(process.env.INTERNAL_API_URL??"http://127.0.0.1:4100").replace(/\/$/,"");const headers=new Headers(init?.headers);headers.set("x-internal-token",process.env.INTERNAL_API_TOKEN??"");headers.set("x-discord-user-id",uid);if(init?.body&&!headers.has("content-type"))headers.set("content-type","application/json");const r=await fetch(`${base}/v1${path}`,{...init,headers,signal:AbortSignal.timeout(15000)});const b:any=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(b?.message??b?.error??`Request failed (${r.status})`),{status:r.status,body:b});return b;}))return;
    if(interaction.isAutocomplete()&&compendiumCommandNames.has(interaction.commandName))return void await handleCompendiumAutocomplete(interaction);
    if(interaction.isChatInputCommand()){
      if(compendiumCommandNames.has(interaction.commandName))return void await handleCompendiumCommand(interaction);
      if(interaction.commandName==="roast")return void await handleRoast(interaction);
      if(interaction.commandName==="roasts")return void await handleRoastPreference(interaction);
      if(interaction.commandName==="banter-status")return void await handleBanterStatus(interaction);
      if(interaction.commandName==="wiki")return void await handleWiki(interaction);
      if(interaction.commandName==="pb")return void await handlePb(interaction);
      if(interaction.commandName==="pb-admin")return void await handlePbAdmin(interaction);
      if(interaction.commandName==="feedback")return void await handleFeedbackCommand(interaction);
      if(interaction.commandName==="feedback-admin")return void await handleFeedbackAdminCommand(interaction,client,guildId!);
      if(await handleMembershipInteraction(interaction))return;
      if(await handleRecruitmentInteraction(interaction))return;
      if(interaction.commandName==="music"||interaction.commandName==="play")return void await handleMusicCommand(interaction);
      if(interaction.commandName==="music-admin"){
        await ensureGuild();
        if(!hasDashboardAdmin(interaction))return void await ephem(interaction,simpleEphemeral("Permission denied","You need the configured dashboard administrator role or Manage Server."));
        return void await ephem(interaction,simpleEphemeral("Music Administration",`Open the dashboard administration page to manage permissions, defaults and integrations.\n${process.env.PUBLIC_DASHBOARD_URL?`${process.env.PUBLIC_DASHBOARD_URL}/dashboard/admin`:"Dashboard URL is not configured."}`));
      }
    }
    if(await handleLegacyPBControls(interaction,{guildId:guildId!,base:pbDashboardUrl(),api:wosbApi,manager:pbManagerAllowed,refresh:async()=>{if(await redis.set(`pb:panel-refresh:${guildId}`,'1','EX',10,'NX')==='OK')await syncPortBattleDiscord(true);},panel:(kind,id,page,uid)=>pbPanelForUser(kind,id,page,uid,pbLang),officerRole:async()=>String((await pbSettings())?.manager_role_id??'')||null}))return;
    if(await handleFeedbackInteraction(interaction))return;
    if(await handleMembershipInteraction(interaction))return;
    if(await handleRecruitmentInteraction(interaction))return;
        if(interaction.isModalSubmit()&&interaction.customId.startsWith("pb:formsubmit:"))return void await interaction.reply({content:'That signup step has expired. Press **Sign up** on the battle again.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
        if(interaction.isModalSubmit()&&interaction.customId.startsWith("pb:rolesubmit:"))return void await pbSubmitRoles(interaction,interaction.customId.split(":").at(-1)!);
        if(interaction.isModalSubmit()&&interaction.customId.startsWith("pb:latemodal:")){const battleId=interaction.customId.split(":").at(-1)!;const value=interaction.fields.getTextInputValue("minutes").trim();const minutes=Number(value);await deferInteractionReply(interaction,{flags:dmSafeFlags(MessageFlags.IsComponentsV2)});if(!Number.isInteger(minutes)||minutes<5||minutes>60)return void await editInteractionReply(interaction,{content:'Enter a whole number from 5 to 60 minutes.'});const detail=await pbQuick(interaction,battleId,'LATE',minutes);return void await editInteractionReply(interaction,{components:pbComponents(detail,interaction.user.id)});}
    if(interaction.isStringSelectMenu()&&/^pb:(ships|preferred):/.test(interaction.customId))return void await interaction.reply({content:'That signup step has expired. Press **Sign up** on the battle again.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
    if(interaction.isStringSelectMenu()&&interaction.customId.startsWith('pb:flares:'))return void await interaction.reply({content:'That signup step has expired. Press **Sign up** on the battle again.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
    if(interaction.isButton()&&interaction.customId.startsWith("pb:")){
      const [,action,battleId]=interaction.customId.split(":");if(!battleId)return;
      if(action==='late')return void await interaction.showModal(pbLateModal(battleId));
      if(action==='form'||action==='detailed')return void await pbOpenForm(interaction,battleId);
      if(action==='tension'){await deferInteractionReply(interaction,{flags:dmSafeFlags(MessageFlags.IsComponentsV2)});const detail=await pbQuick(interaction,battleId,'TENSIONING');return void await editInteractionReply(interaction,{components:pbComponents(detail,interaction.user.id)});}
      if(['nopref','hornyes','hornno','noflares'].includes(action))return void await interaction.reply({content:'That signup step has expired. Press **Sign up** on the battle again.',...(interaction.guildId?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
      if(action==='attending'||action==='waitlist'){await deferInteractionReply(interaction,{flags:dmSafeFlags(MessageFlags.IsComponentsV2)});const detail=await pbQuick(interaction,battleId,action==='waitlist'?'WAITLIST':'ATTENDING');return void await editInteractionReply(interaction,{components:pbComponents(detail,interaction.user.id)});}
    }
    if(interaction.isModalSubmit()&&interaction.customId.startsWith("wiki:correctmodal:")){const answerId=interaction.customId.split(":").at(-1)!;const suggestion=interaction.fields.getTextInputValue("suggestion").trim();await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral});try{const x=await wikiApi("/feedback",interaction.user.id,{method:"POST",body:JSON.stringify({answerId,suggestion,surface:"discord-modal",sourceMessageId:String(interaction.message?.id??""),sourceChannelId:String(interaction.channelId??"")})});return void await editInteractionReply(interaction,{content:x.message??"Thanks — that correction is queued for moderator review."});}catch(err:any){console.warn("[wiki] correction queue failed",err);return void await editInteractionReply(interaction,{content:"I couldn’t queue that Wiki correction just now. Please try again in a moment."});}}
    if(interaction.isButton()&&interaction.customId.startsWith("wiki:correct:")){const answerId=interaction.customId.split(":").at(-1)!;return void await interaction.showModal(wikiCorrectionModal(answerId));}
    if(interaction.isButton()&&interaction.customId.startsWith("wiki:share:")){const answerId=interaction.customId.split(":").at(-1)!;await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral});try{const x=await wikiApi(`/answers/${answerId}/share`,interaction.user.id,{method:"POST",body:JSON.stringify({hours:168})});const base=(process.env.PUBLIC_DASHBOARD_URL??"").replace(/\/$/,"");return void await editInteractionReply(interaction,{content:base?`${base}${x.url}`:`Shared answer created: ${x.url}`});}catch(err:any){return void await editInteractionReply(interaction,{content:`Could not create a share link: ${String(err?.message??err).slice(0,1500)}`});}}
    if(interaction.isModalSubmit()&&interaction.customId.startsWith("music:addmodal:")){
      await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral|MessageFlags.IsComponentsV2});
      (interaction as any)._bomDeferredReply=true;
      const roomId=interaction.customId.split(":").at(-1)!; const room=await roomById(roomId);
      if(!room)return void await ephem(interaction,simpleEphemeral("Music","That voice session is no longer active."));
      if(!await hasMusicPermission(interaction,"USE_MUSIC"))return void await ephem(interaction,simpleEphemeral("Permission denied","You do not have permission to request music in this server."));
      const inRoomVoice=String((interaction.member as any)?.voice?.channelId??"")===String(room.voice_channel_id);
      if(!inRoomVoice&&!await hasMusicPermission(interaction,"MANAGE_MUSIC")&&!await hasMusicPermission(interaction,"DJ"))return void await ephem(interaction,simpleEphemeral("Join voice first","Join this room's voice channel before adding songs to its queue."));
      const query=interaction.fields.getTextInputValue("query"); await renewPrivate(interaction,roomId);
      if(!await claimRequestWindow(room.id,interaction.user.id))return void await ephem(interaction,simpleEphemeral("Slow down","Please wait a moment before sending another request."));
      await submit(room,query,interaction.user.id);
      const locale=await userLocale(interaction.user.id,room); return void await ephem(interaction,simpleEphemeral(tr(locale,"queue"),`**${query.slice(0,120)}** → ${room.name}`));
    }
    if(interaction.isStringSelectMenu()&&interaction.customId.startsWith("music:language:")){
      const roomId=interaction.customId.split(":").at(-1)!;if(!await safeDeferUpdate(interaction))return;const room=await roomById(roomId);if(!room)return;const locale=interaction.values[0]??"en-US";
      await db.query(`INSERT INTO user_music_preferences(guild_id,user_id,language) VALUES($1,$2,$3) ON CONFLICT (guild_id,user_id) DO UPDATE SET language=EXCLUDED.language`,[guildId,interaction.user.id,locale]);
      await renewPrivate(interaction,roomId);const state=await getRoomState(roomId);return void await editInteractionReply(interaction,{components:privatePanel(room,state,undefined,locale,{upNext:(await queueItems(roomId)).slice(0,3),queued:(await queueItems(roomId)).length}).components});
    }
    if(interaction.isStringSelectMenu()&&/^music:filter[12]:/.test(interaction.customId)){
      const roomId=interaction.customId.split(":").at(-1)!;if(!await safeDeferUpdate(interaction))return;const room=await roomById(roomId);if(!room)return;const locale=await userLocale(interaction.user.id,room);const preset=interaction.values[0]??"";
      if(interaction.message?.id)await renewEphemeralByMessage(interaction.message.id,interaction.token);
      if(!Object.prototype.hasOwnProperty.call(FILTER_PRESETS,preset))return void await editInteractionReply(interaction,{components:filterPanel(room,locale,"That filter preset is no longer available.").components});
      if(!await hasMusicPermission(interaction,"MANAGE_FILTERS")&&!await hasMusicPermission(interaction,"DJ"))return void await editInteractionReply(interaction,{components:filterPanel(room,locale,"You need a DJ or filter-management role to change audio filters.").components});
      const state=await getRoomState(roomId);if(!state.workerId)return void await editInteractionReply(interaction,{components:filterPanel(room,locale,"Start playback before applying a filter.").components});
      await publishWorkerCommand(state.workerId,{type:"FILTER",roomId,guildId:guildId!,preset});
      return void await editInteractionReply(interaction,{components:filterPanel(room,locale,`Applied **${preset.replaceAll("_"," ")}**.`).components});
    }
    if(interaction.isStringSelectMenu()&&interaction.customId==='console:music:menu'){
      await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral});
      (interaction as any)._bomDeferredReply=true;
      const room=await chooseRoomForUser(interaction);if(!room)return void await editInteractionReply(interaction,{content:'Join a voice channel first.'});
      if(!await hasMusicPermission(interaction,'USE_MUSIC'))return void await editInteractionReply(interaction,{content:'You do not have permission to use music.'});
      const action=interaction.values[0],state=await getRoomState(room.id);
      if(action==='filters')return void await editInteractionReply(interaction,filterPanel(room,'en-US'));
      if(action==='lyrics')return void await openLyrics(interaction,room,state,'en-US');
      if(action==='recommend'){const q=await recommend(guildId!,state.track?{title:state.track.title,author:state.track.author}:undefined);return void await editInteractionReply(interaction,{content:q??'No recommendation is available yet.'});}
      if(action==='skip'){const result=await requestSkip(room,state,interaction.user.id);return void await editInteractionReply(interaction,{content:result});}
      if(!await hasMusicPermission(interaction,'MANAGE_MUSIC')&&!await hasMusicPermission(interaction,'DJ'))return void await editInteractionReply(interaction,{content:'A DJ or music management role is required.'});
      if(action==='autoplay'){await db.query('UPDATE music_rooms SET autoplay=NOT autoplay WHERE id=$1',[room.id]);return void await editInteractionReply(interaction,{content:`Autoplay ${room.autoplay?'disabled':'enabled'}.`});}
      if(!state.workerId)return void await editInteractionReply(interaction,{content:'No music is playing in your voice channel.'});
      if(action==='pause')await publishWorkerCommand(state.workerId,{type:state.status==='PAUSED'?'RESUME':'PAUSE',roomId:room.id,guildId:guildId!});
      if(action==='stop')await publishWorkerCommand(state.workerId,{type:'STOP',roomId:room.id,guildId:guildId!});
      return void await editInteractionReply(interaction,{content:action==='stop'?'Playback stopped.':'Playback updated.'});
    }
    if(interaction.isButton()&&interaction.customId.startsWith("console:music:")){
      const action=interaction.customId.split(":").at(-1);
      if(action!=="add"){if(!await safeDeferUpdate(interaction))return;}
      const room=await chooseRoomForUser(interaction);
      if(!room)return void await ephem(interaction,simpleEphemeral("BOM Music","Join a Discord voice channel first. The Control Desk will route you to the music bot serving that room."));
      if(!await hasMusicPermission(interaction,"USE_MUSIC"))return void await ephem(interaction,simpleEphemeral("Permission denied","You do not have permission to use music controls in this server."));
      if(action==="add"){try{await interaction.showModal(modalAdd(room.id,"en-US"));}catch(err:any){if(unknownInteraction(err)){diagWarn("interaction","control-desk music request expired",{roomId:room.id,userId:interaction.user?.id??null});return;}throw err;}return;}
      if(action==="whitegirl")return void await ephem(interaction,simpleEphemeral("White Girl Music",await playPreset(room,"white-girl-music",interaction.user.id,"DISCORD")));
      if(action==="controls")return void await openPrivate(interaction,room);
      if(action==="queue")return void await ephem(interaction,queuePanel(room,await queueItems(room.id)));
    }
    if(!interaction.isButton())return;
    const [scope,action,roomId]=interaction.customId.split(":"); if(scope!=="music"||!roomId)return;
    // Discord component interactions must be acknowledged in ~3 seconds. The
    // previous handler did DB/Redis work before deferUpdate(), so a slow Redis
    // stream socket could expire the interaction and crash the controller.
    // Modals are the one exception: show them immediately as the acknowledgement.
    if(action==="add"){
      try{await interaction.showModal(modalAdd(roomId,"en-US"));}catch(err:any){if(unknownInteraction(err)){diagWarn("interaction","add-music interaction expired",{roomId,userId:interaction.user?.id??null});return;}throw err;}
      return;
    }
    if(!await safeDeferUpdate(interaction))return;
    const room=await roomById(roomId); if(!room)return;
    if(!await hasMusicPermission(interaction,"USE_MUSIC"))return void await ephem(interaction,simpleEphemeral("Permission denied","You do not have permission to use music controls in this server."));
    const locale=await userLocale(interaction.user.id,room);
    await renewPrivate(interaction,roomId);
    const state=await getRoomState(roomId);
    if(action==="controls")return void await openPrivate(interaction,room);
    if(action==="close"){ const id=await redis.get(keys.ephemeralUserRoom(interaction.user.id,roomId)); if(id)await expireEphemeralNow(id); await redis.del(keys.ephemeralUserRoom(interaction.user.id,roomId)); return; }
    if(action==="queue")return void await ephem(interaction,queuePanel(room,await queueItems(roomId)));
    if(action==="lyrics")return void await openLyrics(interaction,room,state,locale);
    if(action==="lyricsrefresh"){ const id=await redis.get(keys.ephemeralLyricsUserRoom(interaction.user.id,roomId));if(id){const rec=await getEphemeral(id);if(rec?.messageId===interaction.message?.id)await renewEphemeral(id,interaction.token);}await refreshLyricsPanels(roomId);return; }
    if(action==="lyricsclose"){ const id=await redis.get(keys.ephemeralLyricsUserRoom(interaction.user.id,roomId));if(id)await expireEphemeralNow(id);await redis.del(keys.ephemeralLyricsUserRoom(interaction.user.id,roomId));return; }
    if(action==="filters")return void await ephem(interaction,filterPanel(room,locale));
    if(action==="recommend"){ const q=await recommend(guildId!,state.track?{title:state.track.title,author:state.track.author}:undefined); return void await ephem(interaction,simpleEphemeral(tr(locale,"recommendations"),q??"I don't have enough listening history yet.")); }
    if(action==="whitegirl"){
      const here=String((interaction.member as any)?.voice?.channelId??"")===String(room.voice_channel_id);
      if(!here&&!await hasMusicPermission(interaction,"MANAGE_MUSIC")&&!await hasMusicPermission(interaction,"DJ"))return void await ephem(interaction,simpleEphemeral("Join voice first","Join this room's voice channel, then press it again."));
      return void await ephem(interaction,simpleEphemeral("White Girl Music",await playPreset(room,"white-girl-music",interaction.user.id,"DISCORD")));
    }
    if(action==="pause"&&state.workerId){
      if(!await canControlRoom(room,interaction.user.id))return void await ephem(interaction,simpleEphemeral("Not allowed","Only a DJ can pause while others are listening."));
      await publishWorkerCommand(state.workerId,{type:state.status==="PAUSED"?"RESUME":"PAUSE",roomId,guildId:guildId!}); return;
    }
    if(action==="stop"){
      if(!state.workerId&&!await waitingQueue(roomId))return void await ephem(interaction,simpleEphemeral("Music","Nothing is playing."));
      if(!await canControlRoom(room,interaction.user.id))return void await ephem(interaction,simpleEphemeral("Not allowed","Only a DJ can stop the music while others are listening."));
      await stopRoom(room,state.workerId);
      return void await ephem(interaction,simpleEphemeral("Music","Stopped and cleared the queue."));
    }
    if(action==="skip"&&state.workerId){const result=await requestSkip(room,state,interaction.user.id);return void await ephem(interaction,simpleEphemeral(tr(locale,"voteSkip"),result));}
    if(action==="more")return void await ephem(interaction,simpleEphemeral("More controls",`Dashboard: ${process.env.PUBLIC_DASHBOARD_URL??"not configured"}`));
  }catch(err:any){
    console.error("[interaction-error] Discord interaction failed",{
      interactionId:interaction.id??null,
      interactionType:interaction.type,
      commandName:interaction.isChatInputCommand()?interaction.commandName:undefined,
      customId:(interaction.isButton()||interaction.isStringSelectMenu())?interaction.customId:undefined,
      userId:interaction.user?.id??null,
      guildId:interaction.guildId??null,
      channelId:interaction.channelId??null,
      replied:interaction.isRepliable()?interaction.replied:false,
      deferred:interaction.isRepliable()?interaction.deferred:false,
      error:err
    });
    const safeErrorRespond=async(payload:any)=>{if(!interaction.isRepliable())return;const eph=interaction.guildId?{flags:MessageFlags.Ephemeral}:{};if(interaction.isMessageComponent?.()&&(interaction.deferred||interaction.replied))await interaction.followUp({...payload,...eph}).catch(()=>{});else if(interaction.deferred||interaction.replied)await editInteractionReply(interaction,payload).catch(()=>{});else await interaction.reply({...payload,...eph}).catch(()=>{});};
    if('customId' in interaction&&String(interaction.customId??'').startsWith('pb:')&&interaction.isRepliable()){await safeErrorRespond({content:`Port Battle action failed: ${String(err?.message??'Please try again.').slice(0,1000)}`,allowedMentions:{parse:[]}});return;}
    if(interaction.isRepliable()){
      const music=String((interaction as any).customId??'').startsWith('music:')||String((interaction as any).customId??'').startsWith('console:music:');
      await safeErrorRespond({content:`${music?'Music':'Guild service'}: ${String(err?.message??'Something went wrong. Please try again.').slice(0,1500)}`,allowedMentions:{parse:[]}});
    }
  }
});


async function controllerCommandLoop(){
  let last=await streamTailId(keys.controllerCommands);
  for(;;){
    try{
      const res=await controllerCommandRedis.xread("BLOCK",5000,"COUNT",25,"STREAMS",keys.controllerCommands,last) as any; if(!res)continue;
      for(const [,items] of res)for(const [id,fields] of items){
        last=id; const i=fields.indexOf("payload"); if(i<0)continue;
        const c=JSON.parse(fields[i+1]);
        if(c.type==='REFRESH_MEMBERSHIP'){if(c.guildId===guildId)await refreshMembershipSurfaces(client,c.old);continue;}
        const traceId=String(c.actionId??c.traceId??randomUUID());
        if(c.actionId){const once=await redis.set(`music:action:${c.actionId}:processed`,"1","EX",300,"NX");if(!once){diag("music-action","duplicate command ignored",{traceId,type:c.type,roomId:c.roomId??null});continue;}}
        diag("music-action","controller received action",{traceId,streamId:id,type:c.type,roomId:c.roomId??null,requesterId:c.requesterId??null,query:c.type==="QUEUE"?safeQuery(c.query):undefined});
        const room=await roomById(String(c.roomId)); if(!room){diagWarn("music-action","room/session not found",{traceId,roomId:c.roomId??null,type:c.type});continue;}
        if(c.type==="REFRESH_ROOM"){await refreshPanel(room);continue;}
        if(c.type==="QUEUE"&&typeof c.query==="string")await submit(room,c.query,String(c.requesterId??"dashboard"),traceId,{origin:"USER",surface:"DASHBOARD"}).catch(async(err:any)=>{
          // Nobody waits for an answer here, so the room itself says why nothing plays.
          diagWarn("music-action","request could not start",{traceId,roomId:room.id,error:err?.message??String(err)});
          if((await getRoomState(room.id)).workerId)return;
          await setRoomState(room.id,{status:"ERROR",error:err?.message??"The song could not start",updatedAt:Date.now()});await refreshPanel(room);
        });
        else if(c.type==="PRESET"){const result=await playPreset(room,String(c.preset),String(c.requesterId??""),"DASHBOARD");diag("music-action","playlist preset",{traceId,roomId:room.id,preset:c.preset,result});}
        else if(c.type==="QUEUE_CLEAR"){await redis.del(keys.roomQueue(room.id));await checkpointRoom(guildId!,room.id);await audit(guildId!,String(c.requesterId??"system"),"queue.clear",{roomId:room.id});await refreshPanel(room);}
        else if(c.type==="QUEUE_REMOVE"&&Number.isInteger(c.index)){const removed=await removeQueueAt(room.id,c.index);if(removed){await checkpointRoom(guildId!,room.id);await audit(guildId!,String(c.requesterId??"system"),"queue.remove",{roomId:room.id,index:c.index,requestId:removed.requestId});await refreshPanel(room);}}
        else {
          const state=await getRoomState(room.id); if(c.type==="STOP"){await stopRoom(room,state.workerId);continue;}if(!state.workerId){diagWarn("music-action","control ignored because room has no active worker",{traceId,type:c.type,roomId:room.id,status:state.status});continue;}
          if(c.type==="VOTE_SKIP"){await requestSkip(room,state,String(c.requesterId??""));continue;}
          if(c.type==="SKIP_TO"){
            if(!state.requestId||state.requestId!==c.currentRequestId||!(await queueItems(room.id)).some((item:any)=>item.requestId===c.requestId)){diagWarn("music-action","skip-to ignored because playback or queue changed",{roomId:room.id});continue;}
            const saved=await redis.set(`music:room:${room.id}:skip-to`,JSON.stringify({current:state.requestId,target:c.requestId}),"EX",30,"NX");if(!saved){diagWarn("music-action","skip-to already pending",{roomId:room.id});continue;}
            await publishWorkerCommand(state.workerId,{type:"SKIP",roomId:room.id,guildId:guildId!,expectedRequestId:state.requestId});continue;
          }
          if(c.type==="PAUSE")await publishWorkerCommand(state.workerId,{type:"PAUSE",roomId:room.id,guildId:guildId!});
          if(c.type==="RESUME")await publishWorkerCommand(state.workerId,{type:"RESUME",roomId:room.id,guildId:guildId!});
          if(c.type==="SKIP")await publishWorkerCommand(state.workerId,{type:"SKIP",roomId:room.id,guildId:guildId!});
          if(c.type==="SEEK"&&Number.isFinite(c.positionMs))await publishWorkerCommand(state.workerId,{type:"SEEK",roomId:room.id,guildId:guildId!,positionMs:Number(c.positionMs)});
          if(c.type==="FILTER"&&typeof c.preset==="string"){await publishWorkerCommand(state.workerId,{type:"FILTER",roomId:room.id,guildId:guildId!,preset:c.preset});await db.query(`INSERT INTO room_music_settings(room_id,saved_filter) VALUES($1,$2) ON CONFLICT (room_id) DO UPDATE SET saved_filter=EXCLUDED.saved_filter`,[room.id,c.preset]);}
          if(c.type==="VOLUME"&&Number.isFinite(c.volume))await publishWorkerCommand(state.workerId,{type:"VOLUME",roomId:room.id,guildId:guildId!,volume:Number(c.volume)});
        }
      }
    }catch(err){ console.error("[controller-command-error] stream processing failed",{stream:keys.controllerCommands,lastStreamId:last,error:err}); await new Promise(r=>setTimeout(r,1200)); }
  }
}

async function recoverFailedRoom(roomId:string,workerId:string,reason:string){
  const lock=`music:room:${roomId}:recovery-lock`; if(!await redis.set(lock,"1","EX",15,"NX"))return;
  try{
    const state=await getRoomState(roomId);
    if(state.workerId&&state.workerId!==workerId)return;
    const room=await roomById(roomId);
    if(room)await deleteTrackAnnouncement(room);
    if(state.historyId){
      await endListening(state.historyId);
      await db.query(`UPDATE track_history SET ended_at=COALESCE(ended_at,CURRENT_TIMESTAMP),end_reason=COALESCE(end_reason,$2) WHERE id=$1`,[state.historyId,reason.slice(0,64)]);
    }
    await redis.del(keys.votes(roomId));
    await releaseWorker(roomId,workerId);
    await quarantineWorker(workerId,reason,reason.includes("restarted")?25:60).catch(()=>{});
    await setRoomState(roomId,{...state,status:"ERROR",workerId:undefined,error:reason,updatedAt:Date.now()});
    if(room){
      const restartLike=/restarted|heartbeat|lease|stopped reporting/i.test(reason);
      if(restartLike){
        const recoverySettings=await roomFeatureSettings(guildId!,room.id);
        if(!recoverySettings.recoverQueue){await musicTrace(roomId,'RECOVERY_PAUSED',{detail:'Automatic recovery is disabled; request music to resume saved queue'});await setRoomState(roomId,{status:"IDLE",updatedAt:Date.now()});await refreshPanel(room);return;}
        // Requeue one interrupted active track after surviving queued requests.
        // Never replay it more than once per request ID, even across restarts.
        const replayKey=`music:recovery-once:${state.requestId??'none'}`;
        if(state.requestId&&state.track&&await redis.set(replayKey,'1','EX',86400,'NX')){
          const query=String(state.originalQuery??`${state.track.author} ${state.track.title}`).trim();
          if(query){const replay:QueueItem={requestId:state.requestId,roomId,guildId:guildId!,voiceChannelId:room.voice_channel_id,query,requesterId:state.requesterId??'recovery',requestedAt:Date.now(),traceId:`recover:${state.requestId}`,source:'USER',surface:'SYSTEM',originalQuery:query};
            await enqueue(replay);await checkpointRoom(guildId!,roomId);}
        }
        // Preserve user queue and snapshot across a transient worker failure.
        // Retry queued work through the normal worker-health recovery loop.
        await redis.del(keys.votes(roomId),`music:room:${roomId}:lyrics`,`music:room:${roomId}:metadata`).catch(()=>{});
        await setRoomState(roomId,{status:"ERROR",error:`Worker reconnect: ${reason}`,updatedAt:Date.now()});
        await refreshPanel(room);
        return;
      }
      const next=await dequeue(roomId);
      if(next){try{await startItem(room,next);}catch(err:any){await requeueFirst(next);await setRoomState(roomId,{...state,status:"ERROR",workerId:undefined,error:`${reason}; retry waiting: ${err?.message??"no worker available"}`,updatedAt:Date.now()});await refreshPanel(room);}}
      else if(state.origin==='AUTOPLAY'&&state.track&&state.requestId&&await redis.set(`music:autoplay:retry-once:${state.requestId}`,'1','EX',3600,'NX')){
        diagWarn('autoplay','worker error, trying another recommendation',{roomId,requestId:state.requestId});
        await playNext(roomId);
      }else await refreshPanel(room);
    }
  }finally{await redis.del(lock).catch(()=>{});}
}

/** The check runs every 10 seconds, its record once a minute. */
const healthRecordedAt=new Map<string,number>();
async function workerHealthSweep(){
  try{
    const rooms=await many<RoomRow>(`SELECT * FROM music_rooms WHERE guild_id=$1 AND enabled=TRUE`,[guildId]);
    for(const room of rooms){
      const state=await getRoomState(room.id);
      if(state.status==="IDLE")continue;
      if(!state.workerId){
        // Songs keep waiting while nobody is there to hear them. Nothing would stop the bot in an empty channel.
        if(state.status==="ERROR"&&humansIn(room.voice_channel_id)>0){
          const retryLock=`music:room:${room.id}:retry-lock`;
          if(await redis.set(retryLock,"1","EX",8,"NX")){
            const next=await dequeue(room.id);if(next){try{await startItem(room,next);}catch{await requeueFirst(next);}}
          }
        }
        continue;
      }
      const age=Date.now()-Number(state.updatedAt??0);
      const [heartbeat,lease,mapped,quarantine]=await Promise.all([redis.get(keys.workerHeartbeat(state.workerId)),redis.get(keys.workerLease(state.workerId)),redis.get(keys.roomWorker(room.id)),redis.get(`music:worker:${state.workerId}:quarantine`)]);
      let hb:any=null;try{hb=heartbeat?JSON.parse(heartbeat):null;}catch{}const healthScore=hb?Math.max(0,100-Math.min(35,Number(hb.lavalinkPingMs??0)/20)-Math.min(25,Number(hb.eventLoopLagMs??0)/4)-Math.min(30,Number(hb.recentFailures??0)*7)):0;if(Date.now()-(healthRecordedAt.get(state.workerId)??0)>=60_000){healthRecordedAt.set(state.workerId,Date.now());void recordWorkerHealth(guildId!,state.workerId,hb,Math.round(healthScore),quarantine);}
      const ownershipBroken=!heartbeat||lease!==room.id||mapped!==state.workerId;
      // A paused player may send no updates, and that is fine. A dead worker is caught by its heartbeat.
      const playerSilent=state.status==="PLAYING"&&age>75_000;
      if((ownershipBroken&&age>20_000)||playerSilent)await recoverFailedRoom(room.id,state.workerId,playerSilent?"Worker stopped reporting player updates":"Worker heartbeat or room lease expired");
    }
  }catch(err){console.warn("worker health sweep failed",err);}
}

async function beginHistory(e:any,fallbackReason:string|null=null){
  const h=await db.query(`INSERT INTO track_history(guild_id,room_id,requester_id,identifier,title,author,source_name,uri,artwork_url,isrc,duration_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[guildId,e.roomId,e.requesterId,e.track.identifier,e.track.title,e.track.author,e.track.sourceName,e.track.uri??null,e.track.artworkUrl??null,e.track.isrc??null,e.track.length]);
  const historyId=String(h.insertId??"");const r=e.track?.resolution??{};
  if(historyId)await db.query(`INSERT INTO track_provenance(history_id,guild_id,origin,surface,requested_query,resolver_strategy,resolver_provider,resolver_score,resolution_attempts,fallback_reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,[historyId,guildId,e.origin??"USER",e.surface??"SYSTEM",e.originalQuery??null,r.strategy??null,r.provider??null,r.score??null,r.attempts??null,fallbackReason]);
  return historyId;
}

async function eventLoop(){
  const cursorKey=`music:events:controller-cursor:${guildId}`;
  let last=await redis.get(cursorKey)??await streamTailId(keys.events);
  for(;;){
    try{
      const res=await workerEventRedis.xread("BLOCK",5000,"COUNT",25,"STREAMS",keys.events,last) as any;
      if(!res)continue;
      for(const [,items] of res)for(const [id,fields] of items){
        last=id; const idx=fields.indexOf("payload"); if(idx<0)continue;
        try{const e=JSON.parse(fields[idx+1]) as WorkerEvent;await onWorkerEvent(e);}catch(err){console.error('worker event handling failed',{eventId:id,error:err});}
        await redis.set(cursorKey,id).catch(()=>{});
      }
    }catch(err){console.error("[worker-event-error] worker event stream processing failed",{stream:keys.events,lastStreamId:last,error:err});await new Promise(r=>setTimeout(r,1200));}
  }
}
const leaseRenewAt=new Map<string,number>();
async function onWorkerEvent(e:WorkerEvent){
  if('roomId' in e&&e.roomId&&e.type!=='PLAYER_UPDATE'){
    if(e.type==='METRIC'&&e.metric==='lavalink_resolve_ms')await musicTrace(e.roomId,'RESOLVE',{durationMs:e.valueMs,requestId:e.requestId});
    else if(['TRACK_START','TRACK_END','TRACK_FALLBACK','ERROR','STATE'].includes(e.type))await musicTrace(e.roomId,e.type,{requestId:(e as any).requestId,detail:(e as any).message??(e as any).reason??null});
  }

  if(e.type==="METRIC"){await metric(guildId!,e.metric,e.valueMs,{workerId:e.workerId,roomId:e.roomId,requestId:e.requestId,traceId:e.traceId,...(e.details??{})});return;}
  if(e.type==="READY"){
    // A restarted worker must never resurrect playback. If stale ownership
    // survived long enough to be observed, clear it instead of recovering it.
    const rooms=await many<RoomRow>(`SELECT * FROM music_rooms WHERE guild_id=$1 AND enabled=TRUE`,[guildId]);
    for(const room of rooms){
      const state=await getRoomState(room.id);
      if(state.workerId===e.workerId){
        await releaseWorker(room.id,e.workerId).catch(()=>{});
        await setRoomState(room.id,{status:"IDLE",updatedAt:Date.now()});
        void refreshPanel(room);
      }
    }
    return;
  }
  if(e.type==="TRACK_START"){
    diag("playback","TRACK_START received",{traceId:e.traceId,requestId:e.requestId,workerId:e.workerId,roomId:e.roomId,title:e.track.title,author:e.track.author,source:e.track.sourceName});
    const pending=await getRoomState(e.roomId);
    if((pending.workerId&&pending.workerId!==e.workerId)||(pending.requestId&&pending.requestId!==e.requestId)){
      await publishWorkerCommand(e.workerId,{type:"STOP",roomId:e.roomId,guildId:guildId!}).catch(()=>{}); return;
    }
    const historyId=await beginHistory(e);
    await setRoomState(e.roomId,{status:"PLAYING",workerId:e.workerId,track:e.track,position:0,requesterId:e.requesterId,requestId:e.requestId,historyId,origin:e.origin,surface:e.surface,originalQuery:e.originalQuery,updatedAt:Date.now()});
    await redis.del(keys.votes(e.roomId),`music:room:${e.roomId}:lyrics`,`music:room:${e.roomId}:metadata`);
    const room=await roomById(e.roomId); if(room){await snapshotListeners(room,historyId);await postTrackAnnouncement(room,e.track,e.requesterId);if(room.default_filter&&room.default_filter!=="flat")await publishWorkerCommand(e.workerId,{type:"FILTER",roomId:e.roomId,guildId:guildId!,preset:room.default_filter});}
    if(e.origin==='AUTOPLAY'||e.origin==='RADIO')await redis.set(`music:room:${e.roomId}:autoplay-diagnostics`,JSON.stringify({status:'PLAYING',at:new Date().toISOString(),track:`${e.track.author} — ${e.track.title}`.slice(0,160)}),'EX',86400).catch(()=>{});
    await publishWorkerCommand(e.workerId,{type:"LYRICS",roomId:e.roomId,guildId:guildId!});
    void enrichTrack(e.track).then(async metadata=>{await redis.set(`music:room:${e.roomId}:metadata`,JSON.stringify(metadata),"EX",6*3600);await redis.publish("music:live",JSON.stringify({type:"METADATA",roomId:e.roomId}));const current=await getRoomState(e.roomId);if(current.requestId===e.requestId){const rr=await roomById(e.roomId);if(rr){await refreshPanel(rr);await refreshTrackAnnouncement(rr,e.track,e.requesterId,metadata,Number(current.position??0));}}}).catch(err=>console.warn("metadata enrichment failed",err));
  } else if(e.type==="TRACK_FALLBACK"){
    const previous=await getRoomState(e.roomId);if(previous.workerId&&previous.workerId!==e.workerId)return;
    if(previous.historyId){await endListening(previous.historyId);await db.query(`UPDATE track_history SET ended_at=CURRENT_TIMESTAMP,end_reason='SOURCE_FALLBACK' WHERE id=$1 AND ended_at IS NULL`,[previous.historyId]);}
    const historyId=await beginHistory(e,e.reason);
    await setRoomState(e.roomId,{status:"PLAYING",workerId:e.workerId,track:e.track,position:0,requesterId:e.requesterId,requestId:e.requestId,historyId,origin:e.origin,surface:e.surface,originalQuery:e.originalQuery,error:undefined,updatedAt:Date.now()});
    await redis.del(`music:room:${e.roomId}:lyrics`,`music:room:${e.roomId}:metadata`);const room=await roomById(e.roomId);if(room){await snapshotListeners(room,historyId);await refreshPanel(room);}
    if(e.origin==='AUTOPLAY'||e.origin==='RADIO')await redis.set(`music:room:${e.roomId}:autoplay-diagnostics`,JSON.stringify({status:'PLAYING',at:new Date().toISOString(),track:`${e.track.author} — ${e.track.title}`.slice(0,160)}),'EX',86400).catch(()=>{});
    await publishWorkerCommand(e.workerId,{type:"LYRICS",roomId:e.roomId,guildId:guildId!});
    void enrichTrack(e.track).then(async metadata=>{await redis.set(`music:room:${e.roomId}:metadata`,JSON.stringify(metadata),"EX",6*3600);const rr=await roomById(e.roomId);if(rr)await refreshPanel(rr);}).catch(()=>{});
  } else if(e.type==="PLAYER_UPDATE"){
    const s=await getRoomState(e.roomId); if(s.workerId&&s.workerId!==e.workerId)return;
    const now=Date.now();
    await setRoomState(e.roomId,{...s,workerId:e.workerId,position:e.position,updatedAt:now});
    if(now-(leaseRenewAt.get(e.roomId)??0)>=15_000){leaseRenewAt.set(e.roomId,now);await renewRoomLease(e.roomId,e.workerId);}
    void refreshLyricsPanels(e.roomId);
  } else if(e.type==="STATE"){
    const s=await getRoomState(e.roomId); if(s.workerId&&s.workerId!==e.workerId)return;
    await setRoomState(e.roomId,{...s,workerId:e.workerId,status:e.status,updatedAt:Date.now()}); const room=await roomById(e.roomId); if(room)await refreshPanel(room);
  } else if(e.type==="TRACK_END"){
    const endReason=String(e.reason??"FINISHED");
    if(endReason.toUpperCase()==="REPLACED"){
      const current=await getRoomState(e.roomId);
      const sameOwner=!current.workerId||current.workerId===e.workerId;
      const sameRequest=!e.requestId||!current.requestId||e.requestId===current.requestId;
      if(sameOwner&&sameRequest){diagDebug("playback-fallback","ignored non-terminal TRACK_END reason=replaced",{traceId:e.traceId,requestId:e.requestId,workerId:e.workerId,roomId:e.roomId});return;}
    }
    diag("playback","TRACK_END received",{traceId:e.traceId,requestId:e.requestId,workerId:e.workerId,roomId:e.roomId,reason:endReason});
    const ending=await getRoomState(e.roomId);
    if((ending.workerId&&ending.workerId!==e.workerId)||(e.requestId&&ending.requestId&&e.requestId!==ending.requestId))return;
    const endRoom=await roomById(e.roomId);if(endRoom)await deleteTrackAnnouncement(endRoom);
    if(ending.historyId)await endListening(ending.historyId);
    if(ending.historyId)await db.query(`UPDATE track_history SET ended_at=CURRENT_TIMESTAMP,end_reason=$2 WHERE id=$1 AND ended_at IS NULL`,[ending.historyId,e.reason??"FINISHED"]);
    await redis.del(keys.votes(e.roomId));
    if((e.reason??"").toUpperCase()==="STOPPED"){ const room=await roomById(e.roomId); await redis.del(keys.roomQueue(e.roomId)); await setRoomState(e.roomId,{status:"IDLE",updatedAt:Date.now()}); await checkpointRoom(guildId!,e.roomId).catch(()=>{}); await releaseWorker(e.roomId,e.workerId); if(room)await refreshPanel(room); }
    else {const key=`music:room:${e.roomId}:skip-to`,raw=await redis.get(key);let target:string|undefined;if(raw){await redis.del(key);try{const pending=JSON.parse(raw);if(e.reason==='SKIPPED'&&pending.current===e.requestId)target=pending.target;}catch{}}await playNext(e.roomId,target);}
  } else if(e.type==="LYRICS"){
    const s=await getRoomState(e.roomId);if(s.workerId&&s.workerId!==e.workerId)return;
    await redis.set(`music:room:${e.roomId}:lyrics`,JSON.stringify(e.lyrics),"EX",3600); await redis.publish(`music:room:${e.roomId}:live`,JSON.stringify({kind:"lyrics"})); void refreshLyricsPanels(e.roomId);
  } else if(e.type==="ERROR"&&e.roomId){
    diagWarn("playback-error","worker reported error",{traceId:e.traceId,requestId:e.requestId,workerId:e.workerId,roomId:e.roomId,fatal:Boolean(e.fatal),message:e.message});
    const s=await getRoomState(e.roomId);
    if((s.workerId&&s.workerId!==e.workerId)||(e.requestId&&s.requestId&&e.requestId!==s.requestId))return;
    const room=await roomById(e.roomId);
    if(e.fatal)await recoverFailedRoom(e.roomId,e.workerId,e.message);
    else{await setRoomState(e.roomId,{...s,error:e.message,updatedAt:Date.now()});if(room)await refreshPanel(room);}
  }
}



/** One cron field: *, 5, 1-5, 1,3,5, and steps such as every 15 as * /15, 10-30/5 and 5/20. `first` is the lowest value of the field. */
function cronFieldMatch(field:string,value:number,first=0){
  return field.split(",").some(part=>{
    const [range,stepRaw]=part.split("/"),step=Math.max(1,Number(stepRaw)||1);
    const [from,to]=range==="*"?[first,Infinity]:range!.includes("-")?range!.split("-").map(Number):[Number(range),stepRaw?Infinity:Number(range)];
    return value>=from!&&value<=to!&&(value-from!)%step===0;
  });
}
function cronMatches(expr:string,timezone:string,date=new Date()){
  const parts=expr.trim().split(/\s+/);if(parts.length!==5)return false;
  const values=new Intl.DateTimeFormat("en-US",{timeZone:timezone||"UTC",minute:"2-digit",hour:"2-digit",day:"2-digit",month:"2-digit",weekday:"short",hour12:false}).formatToParts(date);
  const get=(t:string)=>values.find(x=>x.type===t)?.value??"0";const dowMap:any={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
  const minute=Number(get("minute")),hour=Number(get("hour"))%24,day=Number(get("day")),month=Number(get("month")),dow=dowMap[get("weekday")]??0;
  // Sunday is 0 or 7. When both a day of the month and a weekday are given, either one is enough.
  const onDay=cronFieldMatch(parts[2]!,day,1),onWeekday=cronFieldMatch(parts[4]!,dow)||dow===0&&cronFieldMatch(parts[4]!,7);
  const dayOk=parts[2]!.startsWith("*")||parts[4]!.startsWith("*")?onDay&&onWeekday:onDay||onWeekday;
  return cronFieldMatch(parts[0]!,minute)&&cronFieldMatch(parts[1]!,hour)&&cronFieldMatch(parts[3]!,month,1)&&dayOk;
}

let bomRadioSweeping=false;
async function dedicatedBomRadioSweep(){
  if(bomRadioSweeping)return;bomRadioSweeping=true;
  try{
    const conf=await oneOrNone<any>(`SELECT voice_channel_id,stream_url,enabled FROM bom_radio_settings WHERE guild_id=$1`,[guildId]);
    if(!conf?.enabled||!conf.voice_channel_id||!conf.stream_url){await redis.del(`music:radio:reserved:${guildId}`).catch(()=>{});return;}
    await redis.set(`music:radio:reserved:${guildId}`,'8','EX',150);
    const guild=client.guilds.cache.get(guildId!);
    const channel=await guild?.channels.fetch(String(conf.voice_channel_id)).catch(()=>null);
    if(!channel?.isVoiceBased())return;
    const room=await ensureVoiceRoom(String(conf.voice_channel_id));
    if(String(room.preferred_worker_id??'')!=='8')await db.query(`UPDATE music_rooms SET preferred_worker_id='8',autoplay=TRUE WHERE id=$1`,[room.id]);
    const state=await getRoomState(room.id);
    if(state.workerId&&['PLAYING','BUFFERING','PAUSED'].includes(String(state.status)))return;
    // Claim one maintenance iteration across restarts/processes.
    const lock=`music:radio:boot:${guildId}`;
    if(!await redis.set(lock,'1','EX',45,'NX'))return;
    try{const refreshed=await roomByVoice(String(conf.voice_channel_id));if(refreshed)await submit(refreshed,String(conf.stream_url),'BOM Radio',`radio:${randomUUID()}`,{origin:'RADIO',surface:'SYSTEM'});}catch(err){console.warn('[bom-radio] could not start station',err);}
  }catch(err){console.warn('[bom-radio] maintenance failed',err);}finally{bomRadioSweeping=false;}
}
async function startScheduledRadio(schedule:any){
  const lock=`music:schedule:${schedule.id}:${new Date().toISOString().slice(0,16)}`;if(!await redis.set(lock,"1","EX",120,"NX"))return;
  const room=await ensureVoiceRoom(schedule.voice_channel_id);
  await db.query(`INSERT INTO room_music_settings(room_id,autoplay_profile,mood) VALUES($1,$2,$3) ON CONFLICT (room_id) DO UPDATE SET autoplay_profile=EXCLUDED.autoplay_profile,mood=EXCLUDED.mood`,[room.id,schedule.profile,schedule.mood??null]);
  const recent=await oneOrNone<any>(`SELECT title,author FROM track_history WHERE guild_id=$1 ORDER BY RANDOM() LIMIT 1`,[guildId]);await musicTrace(room.id,'RECOMMENDATION',{profile:schedule.profile});
  const q=await smartRecommendation(guildId!,schedule.profile,schedule.mood,recent??undefined,[]);if(q)await submit(room,q,"BOM Radio",`schedule:${schedule.id}:${randomUUID()}`,{origin:"SCHEDULE",surface:"SYSTEM"});
  await db.query(`UPDATE scheduled_radio SET last_started_at=CURRENT_TIMESTAMP WHERE id=$1`,[schedule.id]);await audit(guildId!,schedule.created_by??"system","radio.schedule.start",{scheduleId:schedule.id,roomId:room.id});
}
async function scheduledRadioSweep(){
  const rows=await many<any>(`SELECT * FROM scheduled_radio WHERE guild_id=$1 AND enabled=TRUE`,[guildId]).catch(err=>{console.warn("scheduled radio sweep failed",err);return [];});
  // One schedule that cannot start, such as for a deleted channel, must not hold up the others.
  for(const schedule of rows)try{if(schedule.voice_channel_id&&cronMatches(schedule.cron_expr,schedule.timezone,new Date()))await startScheduledRadio(schedule);}catch(err){console.warn("scheduled radio could not start",{scheduleId:schedule.id,error:err});}
}

startAutomationEngine(client,guildId!);
installHistoryCleanup();
void eventLoop();
void controllerCommandLoop();
const workerWatchdog=setInterval(()=>void workerHealthSweep(),10_000);workerWatchdog.unref();
const radioScheduler=setInterval(()=>void scheduledRadioSweep(),30_000);radioScheduler.unref();void scheduledRadioSweep();
const dedicatedRadioTimer=setInterval(()=>void dedicatedBomRadioSweep(),60_000);dedicatedRadioTimer.unref();setTimeout(()=>void dedicatedBomRadioSweep(),12000).unref();
const portBattleScheduler=setInterval(()=>void portBattleSweep(),10_000);portBattleScheduler.unref();
await client.login(token);
// Real guild voice snapshot comes from the connected bot gateway, never the
// optional and incomplete public Discord server widget JSON.
const publishGuildVoice=async()=>{try{
  const guild=client.guilds.cache.get(String(guildId));if(!guild||!client.isReady())return;
  const channels=new Map<string,{id:string;name:string;position:number;members:any[]}>();
  for(const state of guild.voiceStates.cache.values()){
    const ch=state.channel;if(!ch||!state.member||state.member.user?.bot)continue;
    const id=String(ch.id);let row=channels.get(id);
    if(!row){row={id,name:String(ch.name),position:Number(ch.rawPosition??0),members:[]};channels.set(id,row);}
    const m=state.member;row.members.push({id:String(m.id),username:String(m.displayName??m.user.username),avatar:m.displayAvatarURL({extension:'png',size:128}),channelId:id,status:'online'});
  }
  const voiceChannels=[...channels.values()].sort((a,b)=>a.position-b.position);
  const members=voiceChannels.flatMap(c=>c.members);
  await redis.set(`platform:voice:live:${guildId}`,JSON.stringify({at:Date.now(),members,voiceChannels}), 'EX',45);
}catch(error){console.warn('[voice-presence] snapshot failed',error);}};
client.on('voiceStateUpdate',()=>{void publishGuildVoice();});
const voiceSnapshotTimer=setInterval(()=>void publishGuildVoice(),12_000);voiceSnapshotTimer.unref();
if(client.isReady())void publishGuildVoice();
else client.once('clientReady',()=>{void publishGuildVoice();});
// The supervisor restarts the bot when it stays disconnected (scripts/liveness.mjs).
(globalThis as any).bomDiscordReady=()=>client.isReady();
const platformHeartbeat=async()=>{try{await redis.set(`platform:heartbeat:controller:${guildId}`,JSON.stringify({service:"controller",at:Date.now(),user:client.user?.tag??null,ready:client.isReady()}),"EX",45);}catch{}};
await platformHeartbeat();const platformHeartbeatTimer=setInterval(()=>void platformHeartbeat(),15_000);platformHeartbeatTimer.unref();
setTimeout(()=>void portBattleSweep(),2500);
