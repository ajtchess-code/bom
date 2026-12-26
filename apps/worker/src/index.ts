import {AudioServers,CONNECTED,TOO_MUCH_LOSS,keepServers} from './audioServers.js';
import {getOrJoinVoicePlayer,isCurrentPlayerEvent} from './voiceSession.js';
import {startHoldMs,steadyVoice} from './startHold.js';
import { ActivityType, Client, GatewayIntentBits } from "discord.js";
import { Connectors, Shoukaku } from "shoukaku";
import { randomUUID } from "node:crypto";
import { redis, redisSub, keys, publishEvent, enqueueAll, streamTailId } from "@bom/redis";
import { FILTER_PRESETS, WorkerCommand, type TrackInfo, type QueueItem } from "@bom/shared";
import { resolveSmart, resolverSettingsFromEnv, resolverSettingsFromRow } from "./resolver.js";
// A rejected background promise (Discord event handler, timer, cache refresh) must not take
// the whole service down; the supervisor restart would drop every in-flight request.
process.on("unhandledRejection",reason=>{console.error("[worker] unhandled promise rejection",reason);});

function requiredEnv(name:string):string{
  const value=process.env[name];
  if(!value)throw new Error(`${name} is required`);
  return value;
}
const workerId=requiredEnv("WORKER_ID");
const token=requiredEnv("DISCORD_TOKEN");
const guildId=requiredEnv("DISCORD_GUILD_ID");
const lavalinkConfigured=process.env.LAVALINK_URL??"127.0.0.1:2333";
const lavalinkSecondary=(process.env.LAVALINK_SECONDARY_URLS??"").split(",").map(x=>x.trim()).filter(Boolean);
const lavalinkPassword=process.env.LAVALINK_PASSWORD??"youshallnotpass";
const secureEnv=(process.env.LAVALINK_SECURE??"false").toLowerCase()==="true";
const searchPrefix=process.env.LAVALINK_SEARCH_PREFIX??"ytmsearch:";
const firstSongHoldMs=startHoldMs(process.env.MUSIC_START_HOLD_MS);
/** "host:port", "https://host[:port]", optionally followed by "|password" for a server with its own password. */
function parseLavalinkEndpoint(value:string){
  const idx=value.indexOf("|");
  const address=(idx>=0?value.slice(0,idx):value).trim();
  const rawPass=idx>=0?value.slice(idx+1).trim():"";
  const auth=rawPass||lavalinkPassword;
  return {...parseLavalinkAddress(address),auth};
}
function parseLavalinkAddress(value:string){
  const raw=value.trim();
  if(/^https?:\/\//i.test(raw)){
    const u=new URL(raw);
    return {url:u.host,secure:u.protocol==="https:",restBase:`${u.protocol}//${u.host}`};
  }
  return {url:raw.replace(/\/$/,""),secure:secureEnv,restBase:`${secureEnv?"https":"http"}://${raw.replace(/\/$/,"")}`};
}
const lavalink=parseLavalinkEndpoint(lavalinkConfigured);
const lavalinkEndpoints=[lavalink,...lavalinkSecondary.map(parseLavalinkEndpoint)];

const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildVoiceStates]});
// Shoukaku 4.3's built-in Discord.js connector still listens for the legacy
// `ready` event. Discord.js now exposes `clientReady`, so override only the
// listener hook while preserving Shoukaku's packet/voice integration.
class DiscordClientReadyConnector extends Connectors.DiscordJS {
  public listen(nodes:any[]):void {
    this.client.once("clientReady",()=>this.ready(nodes));
    this.client.on("raw",(packet:any)=>this.raw(packet));
  }
}
const audioServers=new AudioServers();
const serverList=lavalinkEndpoints.map((x,i)=>({name:i===0?"primary":`backup-${i}`,url:x.url,auth:x.auth,secure:x.secure}));
const shoukaku=new Shoukaku(new DiscordClientReadyConnector(client),serverList,{resume:true,resumeTimeout:60,reconnectTries:20,reconnectInterval:5,voiceConnectionTimeout:20,nodeResolver:nodes=>audioServers.rank(nodes.values())[0]});
// Keep blocking stream reads off the general-purpose Redis connection so
// heartbeats, leases and playback state are never stuck behind XREAD BLOCK.
const commandRedis=redis.duplicate();

// Lavalink connectivity/health telemetry. These Shoukaku events make it clear in
// Novonode logs whether a worker is merely logged into Discord or is actually
// connected and ready to use the hosted Lavalink node.
const readyNodes=new Set<string>();
shoukaku.on("ready",(name,lavalinkResume,libraryResume)=>{
  readyNodes.add(name);
  nodeReady=readyNodes.size>0;
  console.log(`[Lavalink] Worker ${workerId}: node ${name} READY (lavalinkResume=${lavalinkResume}, libraryResume=${libraryResume})`);
  if(!lavalinkResume)void continueAfterRestart(name);
});
shoukaku.on("error",(name,error)=>{
  recentFailures++;
  console.error(`[Lavalink] Worker ${workerId}: node ${name} ERROR`,error);
});
shoukaku.on("close",(name,code,reason)=>{
  readyNodes.delete(name);
  nodeReady=readyNodes.size>0;
  console.warn(`[Lavalink] Worker ${workerId}: node ${name} CLOSED code=${code} reason=${reason||"none"}`);
  // A short break heals by itself, and the song goes on meanwhile. After that, use another server.
  const timer=setTimeout(()=>{if(!readyNodes.has(name)){audioServers.markBad(name);void changeServer(name,"the connection to it was lost",true);}},6000);timer.unref?.();
});
shoukaku.on("reconnecting",(name,reconnectsLeft,reconnectInterval)=>{
  console.warn(`[Lavalink] Worker ${workerId}: node ${name} reconnecting; attempts left=${reconnectsLeft}, interval=${reconnectInterval}s`);
});

async function verifyLavalinkRest(){for(const [i,endpoint] of lavalinkEndpoints.entries())await verifyLavalinkEndpoint(endpoint,i===0?"primary":`backup-${i}`);}
async function verifyLavalinkEndpoint(lavalink:{restBase:string;auth:string},label:string){
  const lavalinkPassword=lavalink.auth;
  try{
    const signal=AbortSignal.timeout(10000);
    const versionResponse=await fetch(`${lavalink.restBase}/version`,{headers:{Authorization:lavalinkPassword},signal});
    const version=(await versionResponse.text()).trim();
    const infoResponse=await fetch(`${lavalink.restBase}/v4/info`,{headers:{Authorization:lavalinkPassword},signal});
    if(!infoResponse.ok)throw new Error(`GET /v4/info returned HTTP ${infoResponse.status}`);
    const info:any=await infoResponse.json();
    const pluginNames=Array.isArray(info?.plugins)?info.plugins.map((p:any)=>p?.name).filter(Boolean):[];
    console.log(`[Lavalink] Worker ${workerId}: REST health OK for ${label} at ${lavalink.restBase} (version=${version||info?.version?.semver||"unknown"}, plugins=${pluginNames.length?pluginNames.join(", "):"none reported"})`);
  }catch(err:any){
    console.error(`[Lavalink] Worker ${workerId}: REST health FAILED for ${label} at ${lavalink.restBase}: ${err?.message??err}`);
  }
}

type Runtime={roomId:string;guildId:string;requesterId:string;requestId:string;traceId?:string;player:any;track?:TrackInfo;transitionMode?:string;transitionMs?:number;transitionTimer?:NodeJS.Timeout;fallbackTracks?:any[];fallbackAttempts?:number;fallbackInProgress?:boolean;origin?:string;surface?:string;originalQuery?:string;voiceChannelId?:string;baseVolume?:number;ducked?:boolean;
  /** Set while the first song is loaded but silent. `end` starts it now, with or without sound. */
  hold?:{end:(sound:boolean)=>Promise<void>}};
let runtime:Runtime|null=null;
const dualVoice=process.env.MISFIT_NODELINK==="1" && workerId!=="8";
let captionSession:{playerFor:(cid:string)=>any;holds:()=>boolean}|undefined;
let joining:{roomId:string;channelId:string}|null=null;
async function releaseMusic(roomId:string){
 const lease=keys.workerLease(workerId),mapping=keys.roomWorker(roomId);
 if(process.env.REDIS_URL){
  await redis.eval(`if redis.call('get',KEYS[1])==ARGV[1] then redis.call('del',KEYS[1]) end
   if redis.call('get',KEYS[2])==ARGV[2] then redis.call('del',KEYS[2]) end return 1`,2,lease,mapping,roomId,workerId).catch(()=>{});
 }else{
  if(await redis.get(lease)===roomId)await redis.del(lease);
  if(await redis.get(mapping)===workerId)await redis.del(mapping);
 }
}
async function leaveMusic(){
 if(!captionSession?.holds())await shoukaku.leaveVoiceChannel(guildId).catch(()=>{});
}
let reconnects=0,recentFailures=0,nodeReady=false,lastNodePing=0;
// Lavalink reports, once a minute, how many 20 ms audio frames it sent to Discord
// versus how many it should have. Missing frames are what listeners hear as
// stutter or robotic audio, so we track the loss and Lavalink's CPU load.
let audioHealth:{frameLossPct:number|null;lavalinkCpuPct:number|null;systemCpuPct:number|null;playingPlayers:number|null;audioServers?:number}={frameLossPct:null,lavalinkCpuPct:null,systemCpuPct:null,playingPlayers:null};
let lastStatsUptime=-1,lastPlayerUpdateAt=0;
/** A server that restarted has forgotten the song. Give it back, from where it was. */
async function continueAfterRestart(name:string){
  // Right after a reconnect the library may still drop the connection. See keepServers.
  await new Promise(done=>setTimeout(done,1500));
  const r=runtime,player=r?.player,node:any=shoukaku.nodes.get(name);if(!r||!player?.track||player.node?.name!==name||node?.state!==CONNECTED||audioServers.moving.has(player))return;
  const ok=await audioServers.move(player,node,Date.now()-lastPlayerUpdateAt);
  diagWarn("audio-server",ok?"the audio server restarted; the song goes on":"the audio server restarted and the song could not go on",{roomId:r.roomId,server:name});
  if(!ok&&runtime===r)await failRuntime("The audio server restarted");
}
/** Goes on with the song on another audio server, when the one in use is bad and there is a better one. */
async function changeServer(from:string,why:string,urgent=false){
  const r=runtime,player=r?.player;if(!r||!player||player.node?.name!==from||audioServers.moving.has(player)||!urgent&&!audioServers.mayMove())return;
  // Live captions listen through this same connection, so it has to stay.
  if(captionSession?.playerFor(String(r.voiceChannelId??""))===player)return;
  const target=audioServers.better(shoukaku.nodes.values(),from);
  if(!target){diagWarn("audio-server","no other audio server is ready; set LAVALINK_SECONDARY_URLS to add one",{roomId:r.roomId,server:from,why});return;}
  const moved=await audioServers.move(player,target,Date.now()-lastPlayerUpdateAt);
  diagWarn("audio-server",moved?"moved to another audio server":"could not move to another audio server",{roomId:r.roomId,from,to:target.name,why});
}
// Volume is per voice channel and carries over to the next song. Lavalink plays
// the source's own Opus untouched only at exactly 100; above 100 it amplifies
// and clips loud songs, so 100 is the ceiling.
const MAX_VOLUME=100;
const roomVolume=new Map<string,number>();
function readAudioHealth(){
  const node:any=(runtime?.player as any)?.node??[...((shoukaku as any).nodes?.values?.()??[])][0];
  const st=node?.stats;if(!st)return;
  const f=st.frameStats,cpu=st.cpu??{};
  const expected=f?Number(f.sent??0)+Number(f.nulled??0)+Number(f.deficit??0):0;
  const loss=f&&expected>0?Math.max(0,Math.round((Number(f.nulled??0)+Number(f.deficit??0))/expected*1000)/10):null;
  audioHealth={frameLossPct:Number(st.playingPlayers??0)>0?loss:null,lavalinkCpuPct:Number.isFinite(cpu.lavalinkLoad)?Math.round(cpu.lavalinkLoad*1000)/10:null,systemCpuPct:Number.isFinite(cpu.systemLoad)?Math.round(cpu.systemLoad*1000)/10:null,playingPlayers:Number(st.playingPlayers??0),audioServers:readyNodes.size};
  // Only the worker that is playing logs, once per Lavalink stats update.
  if(runtime&&st.uptime!==lastStatsUptime){lastStatsUptime=st.uptime;
    if(node?.name&&(audioHealth.frameLossPct??0)>=TOO_MUCH_LOSS){audioServers.markBad(node.name);void changeServer(node.name,`${audioHealth.frameLossPct}% of the sound was missing`);}
    if(audioHealth.frameLossPct!==null&&audioHealth.frameLossPct>=2)diagWarn("audio-health","Lavalink is dropping audio frames; listeners will hear stutter",{roomId:runtime.roomId,...audioHealth,frameStats:f,lavalinkPingMs:lastNodePing});
    else if((audioHealth.systemCpuPct??0)>=85)diagWarn("audio-health","Lavalink host CPU is very high",{roomId:runtime.roomId,...audioHealth});
  }
}
let lastHeartbeatPayload="";
let eventLoopLagMs=0;let eventLoopExpected=Date.now()+1000;
setInterval(()=>{const now=Date.now();eventLoopLagMs=Math.max(0,now-eventLoopExpected);eventLoopExpected=now+1000;},1000).unref();
const ignoredEndPlayers=new WeakSet<object>();
const skippedEndPlayers=new WeakSet<object>();
/** Players that just joined a voice channel and have not played anything yet. */
const newPlayers=new WeakSet<object>();

function diag(tag:string,message:string,details:Record<string,unknown>={}){console.log(`[${tag}] ${message} ${JSON.stringify({workerId,...details})}`);}
function diagWarn(tag:string,message:string,details:Record<string,unknown>={}){console.warn(`[${tag}] ${message} ${JSON.stringify({workerId,...details})}`);}
function safeQuery(value:unknown){const raw=String(value??"").replace(/\s+/g," ").trim();if(!raw)return undefined;try{const u=new URL(raw);return `${u.protocol}//${u.host}${u.pathname}`.slice(0,180);}catch{return raw.slice(0,180);}}

function normalizeQuery(q:string){
  if(/^https?:\/\//i.test(q)||/^[a-z]+(?:search|rec):/i.test(q))return q;
  return `${searchPrefix}${q}`;
}
function toInfo(t:any):TrackInfo{
  const i=t.info??{};
  return {encoded:t.encoded,identifier:String(i.identifier??"unknown"),title:String(i.title??"Unknown title"),author:String(i.author??"Unknown artist"),length:Number(i.length??0),uri:i.uri??null,artworkUrl:i.artworkUrl??null,isrc:i.isrc??null,sourceName:String(i.sourceName??"unknown"),isStream:Boolean(i.isStream)};
}
async function setPresence(track?:TrackInfo){
  if(!client.user)return;
  if(track)client.user.setPresence({status:"online",activities:[{name:track.title.slice(0,120),type:ActivityType.Playing}]});
  else client.user.setPresence({status:"idle",activities:[{name:"waiting for music",type:ActivityType.Listening}]});
}

async function failRuntime(message:string){
  const r=runtime;
  if(!r)return;
  diagWarn("playback-error","failing active runtime",{traceId:r.traceId,requestId:r.requestId,roomId:r.roomId,message});
  runtime=null;
  if(r.transitionTimer)clearTimeout(r.transitionTimer);
  ignoredEndPlayers.add(r.player);
  await publishEvent({type:"ERROR",workerId,roomId:r.roomId,guildId:r.guildId,requestId:r.requestId,traceId:r.traceId,message,fatal:true}).catch(()=>{});
  await r.player.stopTrack?.().catch(()=>{});
  await leaveMusic();

  await releaseMusic(r.roomId);
  await setPresence().catch(()=>{});
}

async function play(cmd:Extract<WorkerCommand,{type:"PLAY"}>){
  const startedAt=Date.now();
  try{
    diag("worker-command","PLAY received",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,voiceChannelId:cmd.voiceChannelId,requesterId:cmd.requesterId,query:safeQuery(cmd.query),encoded:Boolean(cmd.encoded)});
    if(cmd.guildId!==guildId)throw new Error("Rejected playback command for a guild other than DISCORD_GUILD_ID");
    if(runtime&&runtime.roomId!==cmd.roomId)return;
    const shardId=client.guilds.cache.get(guildId)?.shardId??0;
    const nodes=[...(shoukaku as any).nodes?.values?.()??[]];
    const connectedNodes=audioServers.rank(nodes);
    const node:any=connectedNodes[0]??(shoukaku as any).nodes?.get?.("primary")??nodes[0];
    if(!node)throw new Error("Lavalink node is not ready");

    // Voice negotiation and Lavalink search are independent. Doing them in
    // parallel removes an entire network round-trip from cold-start playback.
    diag("voice","joining Discord voice channel",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,voiceChannelId:cmd.voiceChannelId,shardId,selfDeaf:!dualVoice});
    let resolvePromise:Promise<{selected:any;remainder:any[]}>;
    if(cmd.encoded){
      resolvePromise=Promise.resolve({selected:{encoded:cmd.encoded,info:cmd.trackInfo??{identifier:"encoded",title:cmd.query,author:"Playlist",length:0,sourceName:"playlist",isStream:false}},remainder:[]});
      diag("resolve","using pre-resolved track",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId});
    }else{
      const normalized=normalizeQuery(cmd.query);
      diag("resolve","resolving request through smart multi-source resolver",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,query:safeQuery(normalized)});
      resolvePromise=(async()=>{
        let resolverSettings=resolverSettingsFromEnv();try{const raw=await redis.get(`music:resolver:settings:${guildId}`);if(raw)resolverSettings=resolverSettingsFromRow(JSON.parse(raw),resolverSettings);}catch{}
        const result=await resolveSmart(node,cmd.query,resolverSettings);
        const resolveMs=Date.now()-startedAt;
        diag("resolve","smart resolution complete",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,provider:result.resolution.provider,score:result.resolution.score,attempts:result.resolution.attempts,fallbacks:result.fallbacks.length,resolveMs});
        void publishEvent({type:"METRIC",workerId,roomId:cmd.roomId,guildId:cmd.guildId,requestId:cmd.requestId,traceId:cmd.traceId,metric:"lavalink_resolve_ms",valueMs:resolveMs,details:{provider:result.resolution.provider,score:result.resolution.score,attempts:result.resolution.attempts,fallbacks:result.fallbacks.length}}).catch(()=>{});
        return result as any;
      })();
    }
    const previousPlayer=shoukaku.players.get(guildId);
    const cohost=captionSession?.playerFor(cmd.voiceChannelId);
    const joinPromise=cohost?Promise.resolve(cohost):getOrJoinVoicePlayer(shoukaku,{guildId,channelId:cmd.voiceChannelId,shardId,deaf:!dualVoice},player=>ignoredEndPlayers.add(player));
    // Wait for both branches to settle before cleanup, so a late voice join
    // cannot recreate an orphan after a failed source resolution.
    const [joined,searched]=await Promise.allSettled([joinPromise,resolvePromise]);
    if(joined.status==='rejected')throw joined.reason;
    if(searched.status==='rejected')throw searched.reason;
    const player=joined.value,resolved=searched.value;
    if(player!==previousPlayer)newPlayers.add(player);
    // On a brand-new voice connection the song is loaded on pause, so its buffer
    // fills while the connection settles. A reused player starts right away.
    const held=firstSongHoldMs>0&&newPlayers.has(player);
    diag("voice","joined Discord voice channel",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,voiceChannelId:cmd.voiceChannelId,joinAndResolveMs:Date.now()-startedAt,held});
    const workerVoice=client.guilds.cache.get(guildId)?.members.me?.voice;
    diag("voice","Discord worker voice state",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,channelId:workerVoice?.channelId??null,selfMute:Boolean(workerVoice?.selfMute),serverMute:Boolean(workerVoice?.serverMute),selfDeaf:Boolean(workerVoice?.selfDeaf),serverDeaf:Boolean(workerVoice?.serverDeaf),suppress:Boolean(workerVoice?.suppress)});
    const resolvedOrigin=["direct-playlist","text-playlist"].includes(String((resolved as any).resolution?.strategy??""))?"PLAYLIST":(cmd as any).origin;
    const current:Runtime={roomId:cmd.roomId,guildId,requesterId:cmd.requesterId,requestId:cmd.requestId,traceId:cmd.traceId,player,transitionMode:cmd.transitionMode,transitionMs:cmd.transitionMs,fallbackTracks:(resolved as any).fallbacks??[],fallbackAttempts:0,origin:resolvedOrigin,surface:(cmd as any).surface,originalQuery:(cmd as any).originalQuery??cmd.query,voiceChannelId:cmd.voiceChannelId,baseVolume:roomVolume.get(cmd.roomId)??100,ducked:false};
    runtime=current;
    ignoredEndPlayers.delete(player);
    wirePlayer(player);
    const selected=resolved.selected;
    if(resolved.remainder.length){
      void (async()=>{
        let queuedCount=0;
        const CHUNK=25;
        for(let i=0;i<resolved.remainder.length;i+=CHUNK){
          if(runtime?.requestId!==cmd.requestId)break;
          const batch=resolved.remainder.slice(i,i+CHUNK);
          await enqueueAll(cmd.roomId,batch.map(t=>{
            const inf=toInfo(t);
            const item:QueueItem={requestId:randomUUID(),roomId:cmd.roomId,guildId:cmd.guildId,voiceChannelId:cmd.voiceChannelId,query:`${inf.author} ${inf.title}`,display:`${inf.author} — ${inf.title}`,encoded:t.encoded,trackInfo:inf,requesterId:cmd.requesterId,requestedAt:Date.now(),traceId:cmd.traceId,source:"PLAYLIST",surface:(cmd as any).surface??"DISCORD",originalQuery:(cmd as any).originalQuery??cmd.query};
            queuedCount++;
            return item;
          }));
        }
        diag("music-queue","playlist remainder queued",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,queued:queuedCount});
        if(queuedCount>0&&runtime?.requestId===cmd.requestId){
          await redis.xadd(keys.controllerCommands,"MAXLEN","~",1000,"*","payload",JSON.stringify({type:"REFRESH_ROOM",roomId:cmd.roomId,guildId:cmd.guildId})).catch(()=>{});
        }
      })().catch(err=>diagWarn("music-queue","playlist remainder queue failed",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,error:err?.message??String(err)}));
    }
    const info=toInfo(selected);
    (info as any).resolution=(resolved as any).resolution;
    current.track=info;
    diag("playback","sending track to Lavalink player",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,title:info.title,author:info.author,source:info.sourceName,lengthMs:info.length,elapsedMs:Date.now()-startedAt});
    const transitionMs=Math.max(0,Number(cmd.transitionMs??0));
    const fadeIn=Boolean(cmd.transitionMode&&cmd.transitionMode!=="OFF"&&cmd.transitionMode!=="GAPLESS"&&transitionMs>0);
    // Send track, volume and pause state in a single Lavalink v4 PATCH so
    // playback starts faster and avoids mid-intro hiccups from redundant PATCHes.
    // At volume 100 with flat filters, Lavalink passes Opus straight through.
    skippedEndPlayers.delete(player);
    const initialVolume=fadeIn?0:Number(current.baseVolume??100);
    const begin=async(sound:boolean)=>{
      if(held&&sound)await player.setPaused(false);
      if(runtime!==current)return;
      if(fadeIn&&sound){
        const steps=8,step=Math.max(25,Math.floor(transitionMs/steps));
        void (async()=>{for(let i=1;i<=steps&&runtime===current;i++){await new Promise(r=>setTimeout(r,step));try{const target=Math.round(i/steps*Number(current.baseVolume??100));await player.setGlobalVolume?.(target);if(i===steps)diag("audio-volume","fade-in reached target volume",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,targetVolume:target,reportedVolume:Number(player.volume??target)});}catch{}}})();
        scheduleFadeOut(current,Number(cmd.startPositionMs??0));
      }else if(fadeIn)await player.setGlobalVolume(Number(current.baseVolume??100));
      // A fallback may have replaced the song while it was silent.
      const track=current.track??info;
      void setPresence(track);
      await publishEvent({type:"TRACK_START",workerId,roomId:cmd.roomId,guildId:cmd.guildId,requesterId:cmd.requesterId,requestId:cmd.requestId,traceId:cmd.traceId,track,origin:current.origin as any,surface:current.surface as any,originalQuery:current.originalQuery});
      const totalWorkerMs=Date.now()-startedAt;
      diag("playback","TRACK_START published",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,title:track.title,author:track.author,totalWorkerMs});
      void publishEvent({type:"METRIC",workerId,roomId:cmd.roomId,guildId:cmd.guildId,requestId:cmd.requestId,traceId:cmd.traceId,metric:"worker_track_start_ms",valueMs:totalWorkerMs,details:{title:track.title,source:track.sourceName}}).catch(()=>{});
    };
    // The wait runs beside the command loop, so stop, skip and pause still work at once.
    let ended:Promise<void>|undefined;
    const end=(sound:boolean)=>ended??=(async()=>{
      while(runtime===current&&current.fallbackInProgress)await new Promise(r=>setTimeout(r,50));
      current.hold=undefined;
      if(runtime!==current)return;
      newPlayers.delete(player);
      try{await begin(sound);}catch(err:any){if(runtime===current)await failRuntime(err?.message??String(err));}
    })();
    if(held)current.hold={end};
    await player.playTrack({
      track:{encoded:selected.encoded,userData:{roomId:cmd.roomId,requesterId:cmd.requesterId,requestId:cmd.requestId,traceId:cmd.traceId}},
      volume:initialVolume,
      paused:held,
      ...(cmd.startPositionMs&&cmd.startPositionMs>0?{position:cmd.startPositionMs}:{}),
    });
    if(!held){newPlayers.delete(player);return await begin(true);}
    void steadyVoice({holdMs:firstSongHoldMs,stopped:()=>runtime!==current||Boolean(ended),connected:async()=>(await player.node.rest.getPlayer(guildId))?.state?.connected})
      .then(async({steady,waitedMs})=>{
        if(runtime!==current||ended)return;
        (steady?diag:diagWarn)("voice",steady?"voice connection is steady; starting the first song":"voice connection is still not steady; starting anyway",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,waitedMs});
        await end(true);
      });
  }catch(err:any){
    const message=err?.message??String(err);
    diagWarn("playback-error","PLAY failed",{traceId:cmd.traceId,requestId:cmd.requestId,roomId:cmd.roomId,voiceChannelId:cmd.voiceChannelId,message});
    void publishEvent({type:"METRIC",workerId,roomId:cmd.roomId,guildId:cmd.guildId,requestId:cmd.requestId,traceId:cmd.traceId,metric:"worker_play_failure",valueMs:Date.now()-startedAt,details:{message}}).catch(()=>{});
    if(runtime?.roomId===cmd.roomId) await failRuntime(message);
    else {
      await leaveMusic();

      await releaseMusic(cmd.roomId);
      await publishEvent({type:"ERROR",workerId,roomId:cmd.roomId,guildId:cmd.guildId,requestId:cmd.requestId,traceId:cmd.traceId,message,fatal:true});
      await setPresence().catch(()=>{});
    }
  }
}

async function attemptRuntimeFallback(reason:string){
  const r=runtime;if(!r?.fallbackTracks?.length||r.fallbackInProgress)return false;
  r.fallbackInProgress=true;
  try{
    while(runtime===r&&r.fallbackTracks?.length){
      const next=r.fallbackTracks.shift();if(!next)return false;
      try{
        r.fallbackAttempts=(r.fallbackAttempts??0)+1;const previous=r.track;const nextInfo=toInfo(next);r.track=nextInfo;
        diagWarn("playback-fallback","switching to resolver fallback",{traceId:r.traceId,requestId:r.requestId,roomId:r.roomId,reason,attempt:r.fallbackAttempts,title:nextInfo.title,author:nextInfo.author,source:nextInfo.sourceName});
        const restoredVolume=r.ducked?Math.max(0,Math.round(Number(r.baseVolume??100)*.35)):Number(r.baseVolume??100);
        const held=Boolean(r.hold);
        await r.player.playTrack({
          track:{encoded:next.encoded,userData:{roomId:r.roomId,requesterId:r.requesterId,requestId:r.requestId,traceId:r.traceId,fallback:true}},
          volume:restoredVolume,
          paused:held,
        });
        if(runtime!==r)return false;
        // Nothing was heard or announced yet; the end of the hold announces this song.
        if(held)return true;
        await setPresence(nextInfo);
        await publishEvent({type:"TRACK_FALLBACK",workerId,roomId:r.roomId,guildId:r.guildId,requesterId:r.requesterId,requestId:r.requestId,traceId:r.traceId,previousTrack:previous,track:nextInfo,reason,origin:r.origin as any,surface:r.surface as any,originalQuery:r.originalQuery});
        return true;
      }catch(err:any){
        diagWarn("playback-fallback","fallback candidate failed",{roomId:r.roomId,message:err?.message??String(err)});
      }
    }
    return false;
  }finally{
    if(runtime===r)r.fallbackInProgress=false;
  }
}

const wired=new WeakSet<object>();
function wirePlayer(player:any){
  if(wired.has(player))return; wired.add(player);
  player.on?.("end",async(e:any)=>{
    if(audioServers.moving.has(player))return;
    if(ignoredEndPlayers.has(player)){ignoredEndPlayers.delete(player);return;}
    if(!isCurrentPlayerEvent(runtime,player,e)||String(e?.reason??'').toUpperCase()==='REPLACED')return;
    const r=runtime!;
    if(r.fallbackInProgress)return;
    const skipped=skippedEndPlayers.has(player);if(skipped)skippedEndPlayers.delete(player);
    if(!skipped&&String(e?.reason??'').toUpperCase()==='LOAD_FAILED'&&r.fallbackTracks?.length){
      if(await attemptRuntimeFallback("Track load failed"))return;
      if(runtime!==r)return;
    }
    if(r.transitionTimer)clearTimeout(r.transitionTimer);
    runtime=null;
    const reason=skipped?"SKIPPED":(e?.reason??"FINISHED");
    diag("playback","player ended track",{traceId:r.traceId,requestId:r.requestId,roomId:r.roomId,reason});
    await setPresence();
    await publishEvent({type:"TRACK_END",workerId,roomId:r.roomId,guildId:r.guildId,requestId:r.requestId,traceId:r.traceId,reason});
  });
  player.on?.("exception",async(e:any)=>{ if(!audioServers.moving.has(player)&&runtime&&isCurrentPlayerEvent(runtime,player,e)){const message=e?.exception?.message??"Playback exception";diagWarn("playback-error","Lavalink player exception",{traceId:runtime.traceId,requestId:runtime.requestId,roomId:runtime.roomId,message});if(!await attemptRuntimeFallback(message))await failRuntime(message);} });
  player.on?.("stuck",async(e:any)=>{ if(!audioServers.moving.has(player)&&runtime&&isCurrentPlayerEvent(runtime,player,e)){diagWarn("playback-error","Lavalink player stuck",{traceId:runtime.traceId,requestId:runtime.requestId,roomId:runtime.roomId});if(!await attemptRuntimeFallback("Playback became stuck"))await failRuntime("Playback became stuck");} });
  player.on?.("update",async(e:any)=>{ lastPlayerUpdateAt=Date.now(); if(runtime&&isCurrentPlayerEvent(runtime,player,e))await publishEvent({type:"PLAYER_UPDATE",workerId,roomId:runtime.roomId,guildId:runtime.guildId,position:Number(e?.state?.position??player.position??0),ping:Number(e?.state?.ping??0)}); });
}

let lyricsRetryAfter=0;
let lyricsPending=false;
async function fetchLyrics(){
  if(!runtime)return;
  const node:any=runtime.player.node; const sessionId=node.sessionId??node.session?.id;
  if(!sessionId)throw new Error("Lavalink session is not ready for lyrics");
  // Ask whichever server is actually playing (the primary or a backup).
  const idx=node.name==="primary"?0:Number(String(node.name??"").replace("backup-",""));
  const endpoint=lavalinkEndpoints[Number.isFinite(idx)?idx:0]??lavalinkEndpoints[0];
  const url=`${endpoint.restBase}/v4/sessions/${encodeURIComponent(sessionId)}/players/${runtime.guildId}/track/lyrics`;
  const r=await fetch(url,{headers:{Authorization:endpoint.auth},signal:AbortSignal.timeout(8000)});
  if(r.status===204)return null;
  if(!r.ok)throw new Error(`Lyrics request failed (${r.status})`);
  return r.json();
}

function scheduleFadeOut(active:Runtime,positionMs:number){
  if(active.transitionTimer){clearTimeout(active.transitionTimer);active.transitionTimer=undefined;}
  const transitionMs=Math.max(0,Number(active.transitionMs??0));
  const enabled=Boolean(active.transitionMode&&active.transitionMode!=="OFF"&&active.transitionMode!=="GAPLESS"&&transitionMs>0);
  if(!enabled||!active.track||active.track.isStream||active.track.length<=transitionMs+500)return;
  const remaining=Math.max(500,active.track.length-Math.max(0,positionMs)-transitionMs);
  const reqId=active.requestId;
  const timer=setTimeout(()=>{void (async()=>{const steps=8,step=Math.max(25,Math.floor(transitionMs/steps));for(let i=steps-1;i>=0&&runtime?.requestId===reqId&&!runtime?.player?.paused;i--){try{await active.player.setGlobalVolume?.(Math.round(i/steps*Number(runtime?.baseVolume??100)));}catch{};await new Promise(r=>setTimeout(r,step));}})();},remaining);
  timer.unref?.();
  active.transitionTimer=timer;
}

async function handle(raw:string){
  const parsed=WorkerCommand.safeParse(JSON.parse(raw)); if(!parsed.success){console.error(`[worker-command] invalid payload worker=${workerId}`,parsed.error);return;} const cmd=parsed.data;
  if(cmd.type==="PLAY"){
    // A delayed command cannot displace another channel's active session.
    if(await redis.get(keys.workerLease(workerId))!==cmd.roomId ||
       await redis.get(keys.roomWorker(cmd.roomId))!==workerId ||
       runtime&&runtime.roomId!==cmd.roomId ||
       captionSession?.holds()&&!captionSession.playerFor(cmd.voiceChannelId))return;
    joining={roomId:cmd.roomId,channelId:cmd.voiceChannelId};
    try{return await play(cmd);}finally{joining=null;}
  }
  diag("worker-command","control received",{type:cmd.type,roomId:cmd.roomId});
  if(cmd.type==="LEAVE"){
    const currentLease=await redis.get(keys.workerLease(workerId));
    if(currentLease&&currentLease!==cmd.roomId&&!currentLease.startsWith("misfit:"))return;
    if(runtime&&runtime.guildId===guildId){
      if(cmd.roomId&&runtime.roomId!==cmd.roomId)return;
      ignoredEndPlayers.add(runtime.player);const r=runtime;runtime=null;if(r.transitionTimer)clearTimeout(r.transitionTimer);await r.player.stopTrack?.().catch(()=>{});
    }
    await leaveMusic();await setPresence();return;
  }
  if(cmd.guildId!==guildId||!runtime||runtime.guildId!==guildId||(cmd.roomId&&runtime.roomId!==cmd.roomId))return;
  const active=runtime;
  if(active.hold&&(cmd.type==="PAUSE"||cmd.type==="RESUME"||cmd.type==="SEEK")){await active.hold.end(cmd.type!=="PAUSE");if(runtime!==active)return;}
  if(cmd.type==="PAUSE"){ if(active.transitionTimer){clearTimeout(active.transitionTimer);active.transitionTimer=undefined;} await active.player.setPaused?.(true).catch?.(()=>{}); if(!active.player.setPaused)await active.player.update({paused:true}); await publishEvent({type:"STATE",workerId,roomId:active.roomId,guildId:active.guildId,status:"PAUSED"}); return; }
  if(cmd.type==="RESUME"){ await active.player.setPaused?.(false).catch?.(()=>{}); if(!active.player.setPaused)await active.player.update({paused:false}); scheduleFadeOut(active,Number(active.player.position??0)); await publishEvent({type:"STATE",workerId,roomId:active.roomId,guildId:active.guildId,status:"PLAYING"}); return; }
  if(cmd.type==="SKIP"){ if(cmd.expectedRequestId && active.requestId!==cmd.expectedRequestId)return; skippedEndPlayers.add(active.player); try{await active.player.stopTrack();}catch(err){skippedEndPlayers.delete(active.player);throw err;} return; }
  if(cmd.type==="STOP"){ roomVolume.delete(active.roomId); ignoredEndPlayers.add(active.player); runtime=null; if(active.transitionTimer)clearTimeout(active.transitionTimer); await active.player.stopTrack?.().catch(()=>{}); await leaveMusic(); await setPresence(); await publishEvent({type:"TRACK_END",workerId,roomId:active.roomId,guildId:active.guildId,requestId:active.requestId,traceId:active.traceId,reason:"STOPPED"}); return; }
  if(cmd.type==="SEEK"){ if(active.transitionTimer){clearTimeout(active.transitionTimer);active.transitionTimer=undefined;} await active.player.seekTo(cmd.positionMs); if(!active.player.paused)scheduleFadeOut(active,Number(cmd.positionMs??0)); return; }
  if(cmd.type==="FILTER"){
    const preset=(FILTER_PRESETS as any)[cmd.preset]??{};
    await active.player.setFilters(preset);
    return;
  }
  if(cmd.type==="VOLUME"){const level=Math.max(0,Math.min(MAX_VOLUME,Math.round(Number(cmd.volume))));active.baseVolume=level;roomVolume.set(active.roomId,level);const applied=active.ducked?Math.max(0,Math.round(level*.35)):level;try{await active.player.setGlobalVolume?.(applied);diag("audio-volume","manual volume applied",{roomId:active.roomId,targetVolume:applied,reportedVolume:Number(active.player.volume??applied),ducked:Boolean(active.ducked)});}catch{}return;}
  if(cmd.type==="LYRICS"){
    const target=runtime;
    if(!target||target.roomId!==cmd.roomId||lyricsPending||Date.now()<lyricsRetryAfter)return;
    lyricsPending=true;
    try{
      const lyrics=await fetchLyrics();
      if(runtime===target)await publishEvent({type:"LYRICS",workerId,roomId:cmd.roomId,guildId:cmd.guildId,lyrics:lyrics??null});
    }catch(err:any){
      // Optional metadata failure must never poison playback state.
      lyricsRetryAfter=Date.now()+300_000;
      console.warn("[lyrics] provider unavailable; retrying after 5 minutes",{workerId,roomId:cmd.roomId,message:err?.message??"Lyrics unavailable"});
      if(runtime===target)await publishEvent({type:"LYRICS",workerId,roomId:cmd.roomId,guildId:cmd.guildId,lyrics:null});
    }finally{lyricsPending=false;}
    return;
  }
}

const voiceActivityChannel=process.env.VOICE_ACTIVITY_REDIS_CHANNEL??"music:voice-activity";
async function applyVoiceActivity(message:string){
  if(!runtime)return;let event:any;try{event=JSON.parse(message);}catch{return;}if(String(event.guildId??guildId)!==guildId||String(event.voiceChannelId??"")!==String(runtime.voiceChannelId??""))return;
  let settings:any=null;try{const raw=await redis.get(`music:resolver:settings:${guildId}`);settings=raw?JSON.parse(raw):null;}catch{}
  if(!runtime)return;if(!settings?.voice_ducking_enabled||String(settings.voice_ducking_provider??"NONE")==="NONE")return;
  const active=Boolean(event.active??(Number(event.activeSpeakers??0)>0)),percent=Math.max(5,Math.min(90,Number(settings.voice_ducking_percent??35))),base=Number(runtime.baseVolume??100),target=active?Math.round(base*percent/100):base;if(runtime.ducked===active)return;runtime.ducked=active;try{await runtime.player.setGlobalVolume?.(target);}catch{}diag("voice-ducking",active?"ducked for voice activity":"restored after voice activity",{roomId:runtime.roomId,voiceChannelId:runtime.voiceChannelId,targetVolume:target,provider:settings.voice_ducking_provider});
}

async function commandLoop(){
  const stream=keys.workerCommands(workerId); let last=await streamTailId(stream);
  for(;;){
    try{
      const res=await commandRedis.xread("BLOCK",5000,"COUNT",20,"STREAMS",stream,last) as any; if(!res)continue;
      for(const [,items] of res)for(const [id,fields] of items){ last=id; const i=fields.indexOf("payload"); if(i>=0)await handle(fields[i+1]); }
    }catch(err){ console.error("worker command loop",err); await new Promise(r=>setTimeout(r,1500)); }
  }
}

setInterval(async()=>{
  try{
    const active=runtime;
    const playerPing=Number((active?.player as any)?.ping??0);if(Number.isFinite(playerPing)&&playerPing>=0)lastNodePing=playerPing;
    try{readAudioHealth();}catch{}
    const signature=JSON.stringify({workerId,userId:client.user?.id??null,tag:client.user?.tag??null,roomId:active?.roomId??null,nodeReady,lavalinkPingMs:lastNodePing,eventLoopLagMs,reconnects,recentFailures,...audioHealth});
    const payload=JSON.stringify({...JSON.parse(signature),at:Date.now()});
    // Avoid redundant persistence churn while recreating the key if Redis restarted or evicted it.
    if(signature!==lastHeartbeatPayload||active){await redis.set(keys.workerHeartbeat(workerId),payload,"EX",30);lastHeartbeatPayload=signature;}
    else{const extended=await redis.expire(keys.workerHeartbeat(workerId),30);if(!extended)await redis.set(keys.workerHeartbeat(workerId),payload,"EX",30);}
    if(active&&runtime===active&&process.env.REDIS_URL){
      await redis.eval(`local lease=redis.call('get',KEYS[1])
       local mapped=redis.call('get',KEYS[2])
       if (lease==ARGV[1] or not lease) and (mapped==ARGV[2] or not mapped) and (lease or mapped) then
        redis.call('set',KEYS[1],ARGV[1],'EX',45)
        redis.call('set',KEYS[2],ARGV[2],'EX',45)
       end return 1`,2,keys.workerLease(workerId),keys.roomWorker(active.roomId),active.roomId,workerId);
    }else if(active&&runtime===active){
      const lease=await redis.get(keys.workerLease(workerId));
      if(runtime!==active)return;
      if(lease===active.roomId)await redis.expire(keys.workerLease(workerId),45);
      else if(!lease)await redis.set(keys.workerLease(workerId),active.roomId,"EX",45,"NX");
      if(runtime===active)await redis.set(keys.roomWorker(active.roomId),workerId,"EX",45);
    }
    if(recentFailures>0)recentFailures=Math.max(0,recentFailures-1);
  }catch(err){console.warn(`[worker] heartbeat failed worker=${workerId}`,err);}
},10_000).unref();

client.once("clientReady",async()=>{
  console.log(`Worker ${workerId} logged in as ${client.user?.tag}`);
  console.log(`[Lavalink] Worker ${workerId}: configured endpoint ${lavalink.restBase}; running authenticated REST preflight...`);
  void verifyLavalinkRest();
  // The list is filled when Discord is ready, so start looking a little later.
  setTimeout(()=>keepServers(shoukaku as any,serverList,name=>{
    readyNodes.delete(name);nodeReady=readyNodes.size>0;reconnects++;
    console.warn(`[Lavalink] Worker ${workerId}: node ${name} was dropped after a failed reconnect; connecting again`);
  }),10_000).unref();
  for(const g of client.guilds.cache.values())if(g.id!==guildId)await g.leave().catch(()=>{});
  if(!client.guilds.cache.has(guildId))console.warn(`Worker ${workerId} is not currently in configured guild ${guildId}`);
  const primaryGuild=client.guilds.cache.get(guildId);
  if(primaryGuild){try{const me=await primaryGuild.members.fetchMe();if(me.nickname!=='BOM Music Bot')await me.setNickname('BOM Music Bot','Consistent BOM Music identity');}catch(err){console.warn('[music] Could not update server nickname for this bot',err);}}
  // A fresh process has no live player. Clear only this worker's own stale
  // lease/mapping from a previous process so the controller can recover the
  // room immediately instead of waiting for lease expiry.
  const staleRoom=await redis.get(keys.workerLease(workerId)).catch(()=>null);
  if(staleRoom&&!staleRoom.startsWith("misfit:"))await releaseMusic(staleRoom);
  await setPresence();
  await redis.set(keys.workerHeartbeat(workerId),JSON.stringify({workerId,userId:client.user!.id,tag:client.user?.tag??null,roomId:null,at:Date.now()}),"EX",20);
  await publishEvent({type:"READY",workerId,userId:client.user!.id,username:client.user!.username});
  await redisSub.subscribe(voiceActivityChannel).catch(()=>{});redisSub.on("message",(channel:string,message:string)=>{if(channel===voiceActivityChannel)void applyVoiceActivity(message);});
  void commandLoop();
  const voiceEnabled=process.env.MISFIT_ENABLED?.trim() || "1";
  if(workerId!=="8" && /^(1|true|yes|on)$/i.test(voiceEnabled)){
    const bridge=new URL("../../../tools/misfit/worker.mjs",import.meta.url).href;
    void import(bridge).then(m=>{captionSession=m.start({
      client,redis,keys,guildId,workerId,
      busy:()=>Boolean(runtime||joining||shoukaku.players.get(guildId)),
      shared:dualVoice?{
        current:()=>runtime?{roomId:runtime.roomId,channelId:runtime.voiceChannelId,player:runtime.player}:joining,
        join:(channelId:string)=>getOrJoinVoicePlayer(shoukaku,{guildId,channelId,shardId:primaryGuild?.shardId??0,deaf:false},p=>ignoredEndPlayers.add(p)),
        leave:async(player:any)=>{if(!runtime&&!joining&&shoukaku.players.get(guildId)===player)await shoukaku.leaveVoiceChannel(guildId);},
        endpoint:(player:any)=>{
          const name=String(player.node.name);
          const node=name==="primary"?lavalinkEndpoints[0]:lavalinkEndpoints[Number(name.slice(7))];
          if(!node)throw Error("Missing voice endpoint");return node;
        }
      }:undefined
    });}).catch((error:Error)=>{
      console.error("[misfit] Worker extension unavailable",error.message);
      if(!process.env.REDIS_URL)return;
      const status=error.message.includes("Opus decoder")?"decoder-error":"startup-error";
      const report=()=>void redis.set("misfit:"+guildId+":worker:"+workerId,status,"EX",45).catch(()=>{});
      report();
      setInterval(report,30000).unref();
    });
  }
});
client.on("guildCreate",g=>{if(g.id!==guildId)void g.leave().catch(()=>{});});
// If someone disconnects or moves this bot in Discord, the player is gone or in
// the wrong room. Stop cleanly (the controller clears the queue and frees the
// bot) instead of holding the lease forever while playing to nobody.
client.on("voiceStateUpdate",(oldState,newState)=>{
  if(newState.guild.id!==guildId||newState.id!==client.user?.id)return;
  const r=runtime;if(!r)return;
  if(newState.channelId&&newState.channelId===r.voiceChannelId)return;
  if(!oldState.channelId||oldState.channelId!==r.voiceChannelId)return;
  diagWarn("voice","worker removed from its voice channel; stopping",{roomId:r.roomId,from:oldState.channelId,to:newState.channelId??null});
  void (async()=>{
    if(runtime!==r)return;
    ignoredEndPlayers.add(r.player);runtime=null;if(r.transitionTimer)clearTimeout(r.transitionTimer);
    await r.player.stopTrack?.().catch(()=>{});
    await shoukaku.leaveVoiceChannel(guildId).catch(()=>{});
    await releaseMusic(r.roomId);
    await setPresence().catch(()=>{});
    await publishEvent({type:"TRACK_END",workerId,roomId:r.roomId,guildId:r.guildId,requestId:r.requestId,traceId:r.traceId,reason:"STOPPED"}).catch(()=>{});
  })();
});
await client.login(token);
