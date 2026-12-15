import {randomUUID} from 'node:crypto';
import {db,pool,many,oneOrNone} from '@bom/db';
import {z} from 'zod';
import {getAlliedGrant} from './pbAllies.js';
import {bomReserveBlock} from './pbBomReserve.js';
import {isPbRole} from '@bom/shared';
const uuid=z.string().uuid(),snow=z.string().regex(/^\d{15,22}$/);
export const PB_SIGNUP_EXPIRE_MINUTES=60;
/** Move battles whose start time passed 60+ minutes ago off the active signup sheet into Finished (awaiting winner/AAR). */
export async function retireExpiredPortBattles(guildId:string):Promise<number>{
 const r=await db.query(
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
   ), reviews AS (
     INSERT INTO pb_battle_reviews(battle_id,guild_id,result,recorded_by)
     SELECT id,$1,'UNKNOWN','auto-expire'
     FROM expired
     ON CONFLICT(battle_id) DO NOTHING
   )
   SELECT id FROM expired`,
  [guildId],
 );
 return r.rowCount??0;
}
export async function closePBResult(guildId:string,id:string,actor:string,result:string,notes?:string,reportUrl?:string,submitReport=false,requireOpen=false){
 if(!['WIN','DRAW','LOSS'].includes(result))throw Object.assign(Error('Choose Win, Draw or Loss.'),{statusCode:400});
 const c=await pool.connect();try{await c.query('BEGIN');const row=(await c.query('SELECT * FROM pb_battles WHERE guild_id=$1 AND id=$2 FOR UPDATE',[guildId,id])).rows[0];if(!row||!['OPEN','CLOSED','FINISHED'].includes(row.status))throw Object.assign(Error('Battle unavailable.'),{statusCode:409});
 const existingReview=(await c.query('SELECT result FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2',[guildId,id])).rows[0];
 if(requireOpen&&row.status==='FINISHED'&&existingReview&&existingReview.result&&existingReview.result!=='UNKNOWN')throw Object.assign(Error('Battle already has a recorded result.'),{statusCode:409});
 await c.query(`INSERT INTO pb_battle_reviews(battle_id,guild_id,result,notes,recorded_by,report_submitted_at,report_url) VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN now() END,$7) ON CONFLICT(battle_id) DO UPDATE SET result=EXCLUDED.result,notes=COALESCE(EXCLUDED.notes,pb_battle_reviews.notes),recorded_by=EXCLUDED.recorded_by,report_submitted_at=COALESCE(EXCLUDED.report_submitted_at,pb_battle_reviews.report_submitted_at),report_url=COALESCE(EXCLUDED.report_url,pb_battle_reviews.report_url),updated_at=now()`,[id,guildId,result,notes??null,actor,submitReport,reportUrl||null]);
 await c.query("UPDATE pb_battles SET status='FINISHED',finished_at=COALESCE(finished_at,now()),revision=revision+1,updated_at=now() WHERE guild_id=$1 AND id=$2",[guildId,id]);await c.query('COMMIT');return {ok:true};}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export function registerPBExperience(app:any,{guildId,requireMember,requireAdmin,pbManager,userId,catalogue}:any){
 app.get('/v1/wosb/pb-experience/settings',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;await db.query('INSERT INTO pb_experience_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING',[guildId]);return oneOrNone('SELECT * FROM pb_experience_settings WHERE guild_id=$1',[guildId]);});
 app.put('/v1/wosb/pb-experience/settings',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const b=z.object({officerChannelId:snow.nullable(),allianceChannelId:snow.nullable(),hornGuideUrl:z.union([z.literal(''),z.string().url().refine(v=>v.startsWith('https://'))]),flareGuideUrl:z.union([z.literal(''),z.string().url().refine(v=>v.startsWith('https://'))]),timezone:z.string(),nightHour:z.number().int().min(0).max(23)}).parse(req.body);try{new Intl.DateTimeFormat('en',{timeZone:b.timezone});}catch{return reply.code(400).send({error:'Invalid time zone.'});}await db.query('INSERT INTO pb_experience_settings(guild_id,officer_channel_id,alliance_channel_id,horn_guide_url,flare_guide_url,timezone,night_hour) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(guild_id) DO UPDATE SET officer_channel_id=EXCLUDED.officer_channel_id,alliance_channel_id=EXCLUDED.alliance_channel_id,horn_guide_url=EXCLUDED.horn_guide_url,flare_guide_url=EXCLUDED.flare_guide_url,timezone=EXCLUDED.timezone,night_hour=EXCLUDED.night_hour',[guildId,b.officerChannelId,b.allianceChannelId,b.hornGuideUrl,b.flareGuideUrl,b.timezone,b.nightHour]);return {ok:true};});
 app.post('/v1/wosb/pb-experience/clock',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const delta=z.union([z.literal(-60),z.literal(60)]).parse(req.body?.delta);const r=await db.query('INSERT INTO pb_discord_settings(guild_id,game_time_offset_minutes) VALUES($1,60+$2::int) ON CONFLICT(guild_id) DO UPDATE SET game_time_offset_minutes=GREATEST(-720,LEAST(720,pb_discord_settings.game_time_offset_minutes+$2::int)),updated_at=now() RETURNING game_time_offset_minutes',[guildId,delta]);return {offset:r.rows[0]?.game_time_offset_minutes};});
 app.post('/v1/wosb/port-battles/:id/result',async(req:any,reply:any)=>{if(!await pbManager(req,reply))return;const b=z.object({result:z.enum(['WIN','DRAW','LOSS']),notes:z.string().max(4000).optional(),reportUrl:z.string().url().max(2000).optional(),submitReport:z.boolean().default(false),requireOpen:z.boolean().default(false)}).parse(req.body);return closePBResult(guildId,uuid.parse(req.params.id),userId(req),b.result,b.notes,b.reportUrl,b.submitReport,b.requireOpen);});
 app.post('/v1/wosb/port-battles/:id/manager-signup',async(req:any,reply:any)=>{if(!await pbManager(req,reply))return;const b=z.object({name:z.string().trim().min(1).max(100),userId:snow.optional(),ship:z.string().min(1).optional(),role:z.string().min(1).optional()}).transform(v=>({...v,ship:v.role??v.ship??''})).parse(req.body);const battle=await oneOrNone<any>("SELECT * FROM pb_battles WHERE guild_id=$1 AND id=$2 AND status IN('OPEN','CLOSED')",[guildId,uuid.parse(req.params.id)]);if(!battle)return reply.code(409).send({error:'Battle closed.'});if(!isPbRole(b.ship))return reply.code(400).send({error:'invalid_role',message:'Choose a role: Heavy, Combat, Siege, Flanker, Barrels or Huracan.'});
 if(b.userId){const response=await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${b.userId}`,{headers:{Authorization:`Bot ${process.env.DISCORD_BOT_TOKEN}`},signal:AbortSignal.timeout(10000)});if(!response.ok)return reply.code(400).send({error:'Selected user is not a current Discord member.'});const m:any=await response.json();if(m.user?.bot)return reply.code(400).send({error:'Choose a player.'});}
 // Which guild the captain flies for: an allied manager adds their own guild's captains; a linked Discord member is
 // BOM unless they hold an allied grant; a name-only guest is a guest.
 const uid=b.userId??null,guest=uid?null:b.name,conflict=uid?'battle_id,user_id':'battle_id,guest_name',managerAlly=req._pbMemberAccess?.pbOnly?req._pbMemberAccess.alliedPB?.tags?.[0]:null;
 const tag=String(managerAlly??(uid?((await getAlliedGrant(guildId,uid).catch(()=>null))?.tags?.[0]??'BOM'):'GUEST')).slice(0,12);
 const existing=await oneOrNone<any>(`SELECT id,confirmed_ship,fleet_pending FROM pb_signups WHERE battle_id=$1 AND ${uid?'user_id=$2':'guest_name=$2'}`,[battle.id,uid??guest]);
 if(!existing?.confirmed_ship&&!existing?.fleet_pending){const inFleet=await many<any>(`SELECT user_id,guild_tag,display_name FROM pb_signups WHERE battle_id=$1 AND id<>$2 AND (confirmed_ship IS NOT NULL OR fleet_pending)`,[battle.id,existing?.id??'00000000-0000-0000-0000-000000000000']),block=bomReserveBlock(battle,{user_id:uid,guild_tag:tag},inFleet);if(block)return reply.code(409).send({error:'bom_places_reserved',message:block});}
 await db.query(`INSERT INTO pb_signups(id,guild_id,battle_id,user_id,guest_name,display_name,ships,preferred_ships,signup_status,confirmed_ship,guild_tag) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$7::jsonb,'ATTENDING',$8,$9) ON CONFLICT(${conflict}) DO UPDATE SET display_name=EXCLUDED.display_name,ships=EXCLUDED.ships,confirmed_ship=EXCLUDED.confirmed_ship,guild_tag=EXCLUDED.guild_tag,fleet_pending=FALSE,assignment_version=pb_signups.assignment_version+1,updated_at=now()`,[randomUUID(),guildId,battle.id,uid,guest,b.name,JSON.stringify([b.ship]),b.ship,tag]);return {ok:true};});
 const manager=async(req:any,reply:any)=>{if(!await pbManager(req,reply))return false;if(req._pbMemberAccess?.pbOnly||req._pbMemberAccess?.allianceOnly){reply.code(403).send({error:'Guild coordinator access required.'});return false;}return true;};
 app.get('/v1/wosb/campaign',async(req:any,reply:any)=>{if(!await manager(req,reply))return;const [steps,battles,members]=await Promise.all([many('SELECT * FROM pb_campaign_steps WHERE guild_id=$1 ORDER BY user_id,starts_at',[guildId]),many("SELECT id,port_name,starts_at,rate FROM pb_battles WHERE guild_id=$1 AND status IN('OPEN','CLOSED') ORDER BY starts_at",[guildId]),many('SELECT user_id,display_name FROM member_profiles WHERE guild_id=$1 ORDER BY display_name',[guildId])]);return {steps,battles,members};});
 app.post('/v1/wosb/campaign',async(req:any,reply:any)=>{if(!await manager(req,reply))return;const b=z.object({userId:snow,displayName:z.string().trim().min(1).max(100),battleId:uuid.nullable().default(null),kind:z.enum(['TENSION','BATTLE','TRAVEL']),origin:z.string().max(100).default(''),destination:z.string().trim().min(1).max(100),startsAt:z.string().datetime(),arriveBy:z.string().datetime(),travelMode:z.enum(['SMALL','LARGE','SAIL']),smallTravels:z.number().int().min(0).max(100),largeTravels:z.number().int().min(0).max(100),note:z.string().max(1000).default('')}).parse(req.body);if(Date.parse(b.arriveBy)<Date.parse(b.startsAt))return reply.code(400).send({error:'Arrival cannot precede departure.'});if(b.travelMode==='SAIL'&&(b.smallTravels||b.largeTravels))return reply.code(400).send({error:'Sailing cannot consume fast travels.'});if(b.battleId&&!await oneOrNone('SELECT id FROM pb_battles WHERE guild_id=$1 AND id=$2',[guildId,b.battleId]))return reply.code(400).send({error:'Invalid battle.'});const id=randomUUID();await db.query('INSERT INTO pb_campaign_steps(id,guild_id,user_id,display_name,battle_id,kind,origin,destination,starts_at,arrive_by,travel_mode,small_travels,large_travels,note,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',[id,guildId,b.userId,b.displayName,b.battleId,b.kind,b.origin,b.destination,b.startsAt,b.arriveBy,b.travelMode,b.smallTravels,b.largeTravels,b.note,userId(req)]);return {ok:true,id};});
 app.delete('/v1/wosb/campaign/:id',async(req:any,reply:any)=>{if(!await manager(req,reply))return;await db.query('DELETE FROM pb_campaign_steps WHERE guild_id=$1 AND id=$2',[guildId,uuid.parse(req.params.id)]);return {ok:true};});
}
