/** Admin → Diagnostics: where the bot reports its own problems, and how the nightly backups went. */
import type {FastifyInstance} from "fastify";
import {db,many} from "@bom/db";
import {discordRequest} from "@bom/redis";
import {ALERT_KINDS,alertMessage,type AlertKind} from "@bom/shared";
import {discordContext} from "./authz.js";

type Deps={guildId:string;userId:(req:any)=>string;requireAdmin:(req:any,reply:any)=>Promise<boolean>};
const OLD_MS=36*3_600_000;
const offsiteReady=()=>["BACKUP_S3_ENDPOINT","BACKUP_S3_BUCKET","BACKUP_S3_KEY_ID","BACKUP_S3_SECRET"].every(k=>process.env[k]?.trim());
const backupsOn=()=>!/^(0|off|false|no)$/i.test(process.env.BACKUP_ENABLED??"on");
export async function backupStatus(now=Date.now()){
  const recent=await many<any>(`SELECT finished_at,ok,bytes::float8 AS bytes,tables,rows::float8 AS rows,offsite,error FROM backup_runs ORDER BY finished_at DESC LIMIT 7`);
  const [good]=await many<any>(`SELECT finished_at FROM backup_runs WHERE ok ORDER BY finished_at DESC LIMIT 1`);
  const age=good?now-new Date(good.finished_at).getTime():null;
  return {enabled:backupsOn(),offsite:offsiteReady(),ownKey:Boolean(process.env.BACKUP_KEY?.trim()),lastGoodAt:good?.finished_at??null,recent,
    status:!backupsOn()?"offline":age===null||age>OLD_MS||recent[0]?.ok===false?"degraded":"healthy"};
}
/** The line on the health overview. */
export async function backupHealth(){
  try{
    const b=await backupStatus(),hours=b.lastGoodAt?Math.round((Date.now()-new Date(b.lastGoodAt).getTime())/3_600_000):null;
    return {key:"backups",label:"Backups",status:b.status,detail:!b.enabled?"Turned off":hours===null?"No backup yet":`Last one ${hours<1?"less than an hour":hours===1?"1 hour":`${hours} hours`} ago${b.offsite?"":", only on this host"}`};
  }catch{return {key:"backups",label:"Backups",status:"degraded",detail:"Backup check unavailable"};}
}
export function registerOperationsRoutes(app:FastifyInstance,{guildId,userId,requireAdmin}:Deps){
  const channels=async()=>Object.fromEntries((await many<any>(`SELECT kind,channel_id FROM bot_alert_channels WHERE guild_id=$1`,[guildId])).map(r=>[r.kind,r.channel_id]));
  app.get("/v1/admin/operations",async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    const [chosen,backups]=await Promise.all([channels(),backupStatus()]);
    return {channels:chosen,backups};
  });
  app.put("/v1/admin/alerts/:kind",async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    const kind=String(req.params.kind) as AlertKind,channelId=req.body?.channelId??null;
    if(!ALERT_KINDS.some(k=>k.kind===kind))return reply.code(404).send({error:"unknown_kind"});
    if(channelId!==null&&!(await discordContext()).textChannels.some((c:any)=>c.id===channelId))return reply.code(400).send({error:"unknown_channel",message:"Choose a text channel from this server."});
    await db.query(`INSERT INTO bot_alert_channels(guild_id,kind,channel_id,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(guild_id,kind) DO UPDATE SET channel_id=EXCLUDED.channel_id,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`,[guildId,kind,channelId,userId(req)]);
    return {ok:true};
  });
  app.post("/v1/admin/alerts/:kind/test",async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    const kind=ALERT_KINDS.find(k=>k.kind===req.params.kind),channel=kind&&(await channels())[kind.kind];
    if(!kind||!channel)return reply.code(400).send({error:"no_channel",message:"Choose a channel first."});
    const r=await discordRequest(`https://discord.com/api/v10/channels/${channel}/messages`,{method:"POST",headers:{authorization:`Bot ${process.env.DISCORD_BOT_TOKEN}`,"content-type":"application/json"},
      body:JSON.stringify(alertMessage({title:`Test: ${kind.label}`,text:`Alerts about this will appear here. ${kind.about}`,tone:"good"}))});
    if(!r.ok)return reply.code(400).send({error:"not_sent",message:r.status===403||r.status===404?"The bot cannot write in that channel. Give it View Channel and Send Messages there.":`Discord did not accept the message (${r.status}). Try again.`});
    return {ok:true};
  });
}
