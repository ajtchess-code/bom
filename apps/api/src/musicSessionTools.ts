import {db} from '@bom/db';
import {redis,publishWorkerCommand,getRoomState} from '@bom/redis';
export function registerMusicSessionTools(app:any,{guildId,requireMember,requirePermission,userId,ensureVoiceRoom}:any){
 const session=async(req:any,reply:any,permission='USE_MUSIC')=>{if(!(await requireMember(req,reply))?.member||!await requirePermission(req,reply,permission))return null;return ensureVoiceRoom(userId(req));};
 app.put('/v1/music/fair-queue',async(req:any,reply:any)=>{const s=await session(req,reply,'MANAGE_QUEUE');if(!s)return;if(typeof req.body?.enabled!=='boolean')return reply.code(400).send({error:'invalid_setting'});await db.query('INSERT INTO room_music_settings(room_id,fair_queue) VALUES($1,$2) ON CONFLICT(room_id) DO UPDATE SET fair_queue=EXCLUDED.fair_queue',[s.room.id,req.body.enabled]);await redis.set(`music:room:${s.room.id}:fair-queue`,req.body.enabled?'1':'0','EX',60);return {ok:true};});
 app.post('/v1/music/lyrics/retry',async(req:any,reply:any)=>{const s=await session(req,reply);if(!s)return;const state=await getRoomState(s.room.id);if(!state.workerId)return reply.code(409).send({error:'no_playback'});if(!await redis.set(`music:lyrics-manual:${s.room.id}`,'1','EX',30,'NX'))return reply.code(429).send({error:'retry_cooldown'});await publishWorkerCommand(state.workerId,{type:'LYRICS',roomId:s.room.id,guildId});return {ok:true};});
}
