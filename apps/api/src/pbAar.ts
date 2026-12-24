// After Action Reports, rebuilt around one alliance-chat post that is easy to update.
//
// - Officers write the result and report, and add any number of screenshots (up to 10), which are stored here.
// - Saving bumps the AAR's revision; the bot then posts it in the alliance channel, or edits its earlier post.
//   Once posted, adding, removing or reordering screenshots (or swapping a captain) updates the post by itself.
// - The roster is simply the battle's fleet from signups. If someone else actually played a slot, officers swap them.
//   Attendance records follow the fleet automatically, so there's nothing to fill in by hand.
import {randomUUID} from 'node:crypto';
import {db,pool,many,oneOrNone} from '@bom/db';
import {discordRequest} from '@bom/redis';
import {pbRoleOrder} from '@bom/shared';
import {isAdministrator} from './authz.js';

export const AAR_MAX_IMAGES=10;
export const AAR_MAX_BYTES=8*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Recognise an image by its first bytes, not by what the browser claimed. */
export function imageMime(bytes:Buffer){
  if(bytes.length>8&&bytes[0]===0x89&&bytes.toString('ascii',1,4)==='PNG')return 'image/png';
  if(bytes.length>3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.length>12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  if(bytes.length>6&&bytes.toString('ascii',0,4)==='GIF8')return 'image/gif';
  return null;
}
export function decodeImage(data:unknown){
  const m=/^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(data??''));if(!m)return {error:'Send the screenshot as an image.'} as const;
  const bytes=Buffer.from(m[1],'base64');if(!bytes.length)return {error:'That image is empty.'} as const;
  if(bytes.length>AAR_MAX_BYTES)return {error:'Screenshots can be up to 8 MB each.'} as const;
  const mime=imageMime(bytes);if(!mime)return {error:'Use PNG, JPEG, WebP or GIF screenshots.'} as const;
  return {bytes,mime} as const;
}

const inFleet=(s:any)=>Boolean(s.confirmed_ship||s.fleet_pending);

/** Attendance records mirror the fleet: everyone in it attended (late if they were late), nobody else did. */
export async function syncAttendanceFromFleet(q:{query:(sql:string,args:any[])=>Promise<any>},guildId:string,battleId:string,actor:string){
  const fleet=(await q.query(`SELECT user_id,late_minutes FROM pb_signups WHERE guild_id=$1 AND battle_id=$2 AND user_id IS NOT NULL AND (confirmed_ship IS NOT NULL OR fleet_pending)`,[guildId,battleId])).rows;
  await q.query(`DELETE FROM pb_attendance_outcomes WHERE guild_id=$1 AND battle_id=$2 AND NOT (user_id IN (SELECT jsonb_array_elements_text($3::jsonb)))`,[guildId,battleId,JSON.stringify(fleet.map((f:any)=>String(f.user_id)))]);
  for(const f of fleet){const late=Number(f.late_minutes)||0;await q.query(`INSERT INTO pb_attendance_outcomes(battle_id,guild_id,user_id,outcome,minutes_late,note,recorded_by,recorded_at) VALUES($1,$2,$3,$4,$5,'From the AAR fleet',$6,now()) ON CONFLICT(battle_id,user_id) DO UPDATE SET outcome=EXCLUDED.outcome,minutes_late=EXCLUDED.minutes_late,note=EXCLUDED.note,recorded_by=EXCLUDED.recorded_by,recorded_at=now()`,[battleId,guildId,String(f.user_id),late?'LATE':'ATTENDED',late,actor]);}
}

/** Deleted reports are kept this long. After that the battle and its screenshots are gone for good. */
const ARCHIVE='1 year';
export async function clearOldReports(guildId:string){
  const old=await many<any>(`SELECT id FROM pb_battles WHERE guild_id=$1 AND status='DELETED' AND deleted_at<now()-interval '${ARCHIVE}'`,[guildId]);
  for(const b of old){
    // The only battle records that don't go with the battle by themselves.
    await db.query('DELETE FROM pb_cancellation_deliveries WHERE battle_id=$1',[b.id]);
    await db.query(`DELETE FROM pb_battles WHERE guild_id=$1 AND id=$2 AND status='DELETED'`,[guildId,b.id]);
  }
  return old.length;
}

export function registerAar(app:any,{guildId,requireMember,pbManager,userId,closePBResult,isOfficer,onImagesChanged,onArchive}:{guildId:string;requireMember:any;pbManager:any;userId:(req:any)=>string;isOfficer:(access:any,uid:string)=>Promise<boolean>;closePBResult:(guildId:string,id:string,actor:string,result:string,notes?:string,reportUrl?:string,submitReport?:boolean)=>Promise<any>;onImagesChanged?:(battleId:string)=>void;onArchive?:()=>void}){
  const clear=()=>void clearOldReports(guildId).catch(err=>app.log.warn({err},'old deleted reports could not be cleared'));
  const timer=setInterval(clear,6*3_600_000);timer.unref();app.addHook('onClose',async()=>clearInterval(timer));setTimeout(clear,90_000).unref();
  async function payload(battleId:string){
    const battle=await oneOrNone<any>('SELECT id,port_name,attacker,defender,starts_at,status,rate,team_size,deleted_at FROM pb_battles WHERE guild_id=$1 AND id=$2',[guildId,battleId]);if(!battle)return null;
    const [review,images,signups,settings]=await Promise.all([
      oneOrNone<any>('SELECT * FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]),
      many<any>('SELECT id,position,mime,octet_length(bytes) AS size FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2 ORDER BY position,created_at',[guildId,battleId]),
      many<any>('SELECT id,user_id,guest_name,display_name,confirmed_ship,fleet_pending,late_minutes,horn_duty,flare_duty,signup_status FROM pb_signups WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]),
      oneOrNone<any>('SELECT alliance_channel_id FROM pb_experience_settings WHERE guild_id=$1',[guildId]),
    ]);
    const person=(s:any)=>({signupId:s.id,userId:s.user_id,name:s.display_name,role:s.confirmed_ship??null,lateMinutes:Number(s.late_minutes)||0,horn:s.horn_duty,flare:s.flare_duty,status:s.signup_status});
    const fleet=signups.filter(inFleet).sort((a,b)=>pbRoleOrder(a.confirmed_ship)-pbRoleOrder(b.confirmed_ship)||String(a.display_name).localeCompare(String(b.display_name))).map(person);
    const others=signups.filter(s=>!inFleet(s)).sort((a,b)=>String(a.display_name).localeCompare(String(b.display_name))).map(person);
    const rev=Number(review?.aar_revision??0),posted=Number(review?.aar_posted_revision??0);
    return {battle,fleet,others,images:images.map(i=>({id:i.id,size:Number(i.size),url:`/api/internal/wosb/port-battles/${battleId}/aar/images/${i.id}`})),
      review:review?{result:review.result,notes:review.notes??'',submitted:Boolean(review.report_submitted_at),revision:rev,postedRevision:posted,postedAt:review.aar_posted_at,messageId:review.aar_message_id,channelId:review.aar_channel_id,postError:review.aar_post_error,pending:Boolean(review.report_submitted_at)&&rev>posted}:null,
      allianceChannelSet:Boolean(settings?.alliance_channel_id),maxImages:AAR_MAX_IMAGES};
  }
  const bump=(battleId:string)=>db.query(`UPDATE pb_battle_reviews SET aar_revision=aar_revision+1,aar_post_error=NULL,updated_at=now() WHERE guild_id=$1 AND battle_id=$2 AND report_submitted_at IS NOT NULL`,[guildId,battleId]);
  const okId=(id:any)=>UUID.test(String(id));
  const adminOnly={error:'administrator_required',message:'Only people with Administrator in the Discord server can do this.'};
  const audit=(actor:string,action:string,details:any)=>db.query('INSERT INTO audit_log(guild_id,actor_id,action,details) VALUES($1,$2,$3,$4)',[guildId,actor,action,JSON.stringify(details)]);

  // Officers see every AAR (and drafts); everyone else can read an AAR once it has been saved.
  app.get('/v1/wosb/port-battles/:id/aar',async(req:any,reply:any)=>{const access=await requireMember(req,reply);if(!access?.member)return;if(!okId(req.params.id))return reply.code(400).send({error:'invalid_battle'});
    const officer=await isOfficer(access,userId(req));if(!officer&&access.pbOnly){if(!await pbManager(req,reply))return;}
    const p=await payload(String(req.params.id));if(!p)return reply.code(404).send({error:'battle_not_found'});
    const administrator=await isAdministrator(userId(req));
    if(p.battle.status==='DELETED'&&!administrator)return reply.code(404).send({error:'aar_deleted',message:'This report was deleted.'});
    if(!officer&&!access.pbOnly&&!p.review?.submitted)return reply.code(404).send({error:'aar_not_written',message:'No report has been written for this battle yet.'});
    const sends=await many<any>('SELECT channel_id,sent_at,message_id,error,created_at FROM pb_aar_sends WHERE guild_id=$1 AND battle_id=$2 ORDER BY created_at DESC LIMIT 10',[guildId,p.battle.id]);
    return {...p,guildId,officer,administrator,sends:sends.map(x=>({channelId:x.channel_id,sentAt:x.sent_at,messageId:x.message_id,error:x.error,requestedAt:x.created_at}))};});

  // Every saved AAR, newest first, for the After Action Reports page.
  app.get('/v1/wosb/aar-reports',async(req:any,reply:any)=>{const access=await requireMember(req,reply);if(!access?.member)return;if(access.pbOnly||access.allianceOnly)return reply.code(403).send({error:'bom_members_only'});
    const officer=await isOfficer(access,userId(req)),administrator=await isAdministrator(userId(req)),archived=String(req.query?.archived??'')==='1';
    if(archived&&!administrator)return reply.code(403).send(adminOnly);
    const rows=await many<any>(`SELECT b.deleted_at,(SELECT coalesce(p.display_name,p.captain_name) FROM member_profiles p WHERE p.guild_id=b.guild_id AND p.user_id=b.deleted_by) AS deleted_by_name,b.id,b.port_name,b.attacker,b.defender,b.starts_at,b.rate,b.team_size,b.status,r.result,r.notes,r.report_submitted_at,r.aar_channel_id,r.aar_message_id,r.aar_posted_at,r.aar_post_error,r.aar_revision,r.aar_posted_revision,
        (SELECT COUNT(*)::int FROM pb_aar_images i WHERE i.battle_id=b.id) AS image_count,
        (SELECT i.id FROM pb_aar_images i WHERE i.battle_id=b.id ORDER BY i.position,i.created_at LIMIT 1) AS cover_id,
        GREATEST(
          (SELECT COUNT(*)::int FROM pb_signups s WHERE s.battle_id=b.id AND (s.confirmed_ship IS NOT NULL OR s.fleet_pending)),
          COALESCE((SELECT m.ally_count FROM pb_aar_scoreboard_meta m WHERE m.battle_id=b.id),0)
        ) AS fleet_count
      FROM pb_battles b LEFT JOIN pb_battle_reviews r ON r.battle_id=b.id
      WHERE b.guild_id=$1 AND CASE WHEN $3 THEN b.status='DELETED' AND b.deleted_at IS NOT NULL ELSE b.status<>'DELETED' AND (r.report_submitted_at IS NOT NULL OR ($2 AND b.status='FINISHED')) END
      ORDER BY b.deleted_at DESC NULLS LAST,b.starts_at DESC NULLS LAST LIMIT 300`,[guildId,officer,archived]);
    return {officer,administrator,guildId,reports:rows.map(r=>({deletedAt:r.deleted_at,deletedBy:r.deleted_by_name,id:r.id,port:r.port_name,attacker:r.attacker,defender:r.defender,startsAt:r.starts_at,rate:r.rate,teamSize:r.team_size,result:r.result,
      summary:String(r.notes??'').replace(/\s+/g,' ').trim().slice(0,220),written:Boolean(r.report_submitted_at),images:Number(r.image_count),fleet:Number(r.fleet_count),
      cover:r.cover_id?`/api/internal/wosb/port-battles/${r.id}/aar/images/${r.cover_id}`:null,
      post:r.aar_message_id?{channelId:r.aar_channel_id,messageId:r.aar_message_id,at:r.aar_posted_at}:null,postError:r.aar_post_error,pending:Boolean(r.report_submitted_at)&&Number(r.aar_revision)>Number(r.aar_posted_revision)}))};});

  // Deleting a report takes its battle off every list and out of the rankings. It can be put back for a year.
  app.delete('/v1/wosb/aar-reports/:id',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;if(!await isAdministrator(userId(req)))return reply.code(403).send(adminOnly);
    if(!okId(req.params.id))return reply.code(400).send({error:'invalid_battle'});
    const r=await db.query(`UPDATE pb_battles b SET deleted_status=status,status='DELETED',deleted_at=now(),deleted_by=$3,revision=revision+1,updated_at=now() WHERE guild_id=$1 AND id=$2
      AND (status='FINISHED' OR status<>'DELETED' AND EXISTS(SELECT 1 FROM pb_battle_reviews v WHERE v.battle_id=b.id AND v.report_submitted_at IS NOT NULL)) RETURNING port_name`,[guildId,String(req.params.id),userId(req)]);
    if(!r.rowCount)return reply.code(404).send({error:'report_not_found',message:'That report no longer exists.'});
    await audit(userId(req),'aar.delete',{battleId:req.params.id,port:r.rows[0].port_name});onArchive?.();return {ok:true};
  });
  app.post('/v1/wosb/aar-reports/:id/restore',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;if(!await isAdministrator(userId(req)))return reply.code(403).send(adminOnly);
    if(!okId(req.params.id))return reply.code(400).send({error:'invalid_battle'});
    const r=await db.query(`UPDATE pb_battles SET status=coalesce(deleted_status,'FINISHED'),deleted_status=NULL,deleted_at=NULL,deleted_by=NULL,revision=revision+1,updated_at=now() WHERE guild_id=$1 AND id=$2 AND status='DELETED' AND deleted_at IS NOT NULL RETURNING port_name`,[guildId,String(req.params.id)]);
    if(!r.rowCount)return reply.code(404).send({error:'report_not_found',message:'That report is not in the archive.'});
    await audit(userId(req),'aar.restore',{battleId:req.params.id,port:r.rows[0].port_name});onArchive?.();return {ok:true};
  });

  // Text channels the bot can be asked to send an AAR to. Cached for a minute.
  let channelCache:{at:number,list:any[]}|null=null;
  async function textChannels(){
    if(channelCache&&Date.now()-channelCache.at<60_000)return channelCache.list;
    const r=await discordRequest(`https://discord.com/api/v10/guilds/${guildId}/channels`,{headers:{authorization:`Bot ${process.env.DISCORD_BOT_TOKEN}`},signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw new Error('discord_channels_unavailable');const all:any[]=await r.json() as any[];
    const cats=new Map(all.filter(c=>c.type===4).map(c=>[String(c.id),{name:String(c.name),position:Number(c.position)}]));
    const list=all.filter(c=>c.type===0||c.type===5).map(c=>{const cat=c.parent_id?cats.get(String(c.parent_id)):null;return {id:String(c.id),name:String(c.name),category:cat?.name??null,order:[cat?cat.position:-1,Number(c.position)]};})
      .sort((a,b)=>a.order[0]-b.order[0]||a.order[1]-b.order[1]).map(({order,...c})=>c);
    channelCache={at:Date.now(),list};return list;
  }
  app.get('/v1/wosb/aar-channels',async(req:any,reply:any)=>{const access=await requireMember(req,reply);if(!access?.member)return;if(!await isOfficer(access,userId(req)))return reply.code(403).send({error:'pb_manager_required',message:'Port Battle officer access is required.'});
    try{return {channels:await textChannels()};}catch{return reply.code(503).send({error:'discord_unavailable',message:'Discord channels are unavailable right now. Try again shortly.'});}});

  // Ask the bot to send this AAR to a channel. It posts a fresh copy there (the alliance-chat post is unaffected).
  app.post('/v1/wosb/port-battles/:id/aar/send',async(req:any,reply:any)=>{const access=await requireMember(req,reply);if(!access?.member)return;if(!await isOfficer(access,userId(req)))return reply.code(403).send({error:'pb_manager_required',message:'Port Battle officer access is required.'});
    const battleId=String(req.params.id),channelId=String(req.body?.channelId??'');if(!okId(battleId))return reply.code(400).send({error:'invalid_battle'});if(!/^\d{15,22}$/.test(channelId))return reply.code(400).send({error:'channel_required',message:'Choose a channel.'});
    const review=await oneOrNone<any>('SELECT report_submitted_at FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]);if(!review?.report_submitted_at)return reply.code(409).send({error:'aar_not_written',message:'Save the AAR before sending it.'});
    let channels:any[];try{channels=await textChannels();}catch{return reply.code(503).send({error:'discord_unavailable',message:'Discord channels are unavailable right now. Try again shortly.'});}
    const ch=channels.find(c=>c.id===channelId);if(!ch)return reply.code(400).send({error:'unknown_channel',message:'That channel is not a text channel in this server.'});
    const recent=await oneOrNone<any>(`SELECT 1 FROM pb_aar_sends WHERE guild_id=$1 AND battle_id=$2 AND channel_id=$3 AND (sent_at IS NULL AND error IS NULL OR created_at>now()-interval '30 seconds')`,[guildId,battleId,channelId]);
    if(recent)return reply.code(409).send({error:'already_sending',message:`It is already on its way to #${ch.name}.`});
    await db.query('INSERT INTO pb_aar_sends(id,guild_id,battle_id,channel_id,requested_by) VALUES($1,$2,$3,$4,$5)',[randomUUID(),guildId,battleId,channelId,userId(req)]);
    return {ok:true,channel:ch};});


  // Save (or update) the AAR: closes the battle if it's still open, and queues the alliance-chat post or its edit.
  app.put('/v1/wosb/port-battles/:id/aar',async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;const battleId=String(req.params.id);if(!okId(battleId))return reply.code(400).send({error:'invalid_battle'});
    const b=req.body??{},result=String(b.result??'');if(!['WIN','DRAW','LOSS'].includes(result))return reply.code(400).send({error:'result_required',message:'Choose Win, Draw or Loss.'});
    const notes=String(b.notes??'').slice(0,4000);
    await closePBResult(guildId,battleId,userId(req),result,notes,undefined,true);
    await db.query(`UPDATE pb_battle_reviews SET notes=$3,aar_revision=aar_revision+1,aar_post_error=NULL,updated_at=now() WHERE guild_id=$1 AND battle_id=$2`,[guildId,battleId,notes]);
    await syncAttendanceFromFleet(db as any,guildId,battleId,userId(req));
    onImagesChanged?.(battleId);
    return payload(battleId);
  });

  // Close out a battle's AAR when screenshots are unavailable so it clears Discord pending prompts.
  app.post('/v1/wosb/port-battles/:id/aar/close-without-screenshots',async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;const battleId=String(req.params.id);if(!okId(battleId))return reply.code(400).send({error:'invalid_battle'});
    const b=req.body??{};
    const rawResult=b.result!==undefined&&b.result!==null&&String(b.result).trim()!==''?String(b.result).trim().toUpperCase():null;
    if(rawResult!==null&&!['WIN','DRAW','LOSS','UNKNOWN'].includes(rawResult))return reply.code(400).send({error:'invalid_result',message:'Choose Win, Draw, Loss, or Unknown.'});
    const rawNotes=typeof b.notes==='string'?b.notes.trim().slice(0,4000):'';
    const postToAlliance=Boolean(b.postToAlliance);
    const actor=userId(req);
    const tx=await pool.connect();let committed=false;
    try{
      await tx.query('BEGIN');
      const battle=(await tx.query('SELECT status FROM pb_battles WHERE guild_id=$1 AND id=$2 FOR UPDATE',[guildId,battleId])).rows[0];
      if(!battle){await tx.query('ROLLBACK');return reply.code(404).send({error:'battle_not_found'});}
      if(!['OPEN','CLOSED','FINISHED'].includes(String(battle.status))){await tx.query('ROLLBACK');return reply.code(409).send({error:'battle_unavailable',message:'Battle unavailable.'});}
      const existing=(await tx.query('SELECT result,notes,aar_revision,aar_posted_revision FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2 FOR UPDATE',[guildId,battleId])).rows[0];
      const finalResult=rawResult??(existing?.result&&['WIN','DRAW','LOSS','UNKNOWN'].includes(String(existing.result))?String(existing.result):'UNKNOWN');
      const finalNotes=rawNotes||(String(existing?.notes??'').trim()?String(existing.notes).slice(0,4000):'Closed out without screenshots.');
      await tx.query(`UPDATE pb_battles SET status='FINISHED',finished_at=COALESCE(finished_at,now()),revision=revision+1,updated_at=now() WHERE guild_id=$1 AND id=$2`,[guildId,battleId]);
      if(postToAlliance){
        await tx.query(
          `INSERT INTO pb_battle_reviews(battle_id,guild_id,result,notes,recorded_by,report_submitted_at,aar_revision,aar_posted_revision,aar_post_error)
           VALUES($1,$2,$3,$4,$5,now(),1,0,NULL)
           ON CONFLICT(battle_id) DO UPDATE SET
             result=EXCLUDED.result,notes=EXCLUDED.notes,recorded_by=EXCLUDED.recorded_by,
             report_submitted_at=COALESCE(pb_battle_reviews.report_submitted_at,now()),
             aar_revision=pb_battle_reviews.aar_revision+1,aar_post_error=NULL,updated_at=now()`,
          [battleId,guildId,finalResult,finalNotes,actor],
        );
      }else{
        await tx.query(
          `INSERT INTO pb_battle_reviews(battle_id,guild_id,result,notes,recorded_by,report_submitted_at,aar_revision,aar_posted_revision,aar_post_error)
           VALUES($1,$2,$3,$4,$5,now(),0,0,NULL)
           ON CONFLICT(battle_id) DO UPDATE SET
             result=EXCLUDED.result,notes=EXCLUDED.notes,recorded_by=EXCLUDED.recorded_by,
             report_submitted_at=COALESCE(pb_battle_reviews.report_submitted_at,now()),
             aar_posted_revision=GREATEST(pb_battle_reviews.aar_posted_revision,pb_battle_reviews.aar_revision),
             aar_post_error=NULL,updated_at=now()`,
          [battleId,guildId,finalResult,finalNotes,actor],
        );
      }
      await syncAttendanceFromFleet(tx,guildId,battleId,actor);
      await tx.query('COMMIT');committed=true;
    }finally{if(!committed)await tx.query('ROLLBACK').catch(()=>{});tx.release();}
    return payload(battleId);
  });

  app.get('/v1/wosb/port-battles/:id/aar/images/:imageId',async(req:any,reply:any)=>{
    const access=await requireMember(req,reply);if(!access?.member)return;
    if(!okId(req.params.id)||!okId(req.params.imageId))return reply.code(400).send({error:'invalid_image'});
    const battleId=String(req.params.id),officer=await isOfficer(access,userId(req));
    if((await oneOrNone<any>('SELECT status FROM pb_battles WHERE guild_id=$1 AND id=$2',[guildId,battleId]))?.status==='DELETED'&&!await isAdministrator(userId(req)))return reply.code(404).send({error:'image_not_found'});
    if(!officer){
      if(access.pbOnly){if(!await pbManager(req,reply))return;}
      else{const rev=await oneOrNone<any>('SELECT report_submitted_at FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]);if(!rev?.report_submitted_at)return reply.code(404).send({error:'aar_not_written',message:'No report has been written for this battle yet.'});}
    }
    const img=await oneOrNone<any>('SELECT mime,bytes FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2 AND id=$3',[guildId,battleId,String(req.params.imageId)]);if(!img)return reply.code(404).send({error:'image_not_found'});
    return reply.type(img.mime).header('cache-control','private, max-age=86400, immutable').send(img.bytes);
  });
  app.post('/v1/wosb/port-battles/:id/aar/images',{bodyLimit:12*1024*1024},async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;const battleId=String(req.params.id);if(!okId(battleId))return reply.code(400).send({error:'invalid_battle'});
    if(!await oneOrNone('SELECT id FROM pb_battles WHERE guild_id=$1 AND id=$2',[guildId,battleId]))return reply.code(404).send({error:'battle_not_found'});
    const img=decodeImage(req.body?.data);if('error' in img)return reply.code(400).send({error:'invalid_image',message:img.error});
    const count=await oneOrNone<any>('SELECT COUNT(*)::int n,COALESCE(MAX(position),-1)::int last FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]);
    if(Number(count?.n)>=AAR_MAX_IMAGES)return reply.code(409).send({error:'too_many_images',message:`An AAR can have up to ${AAR_MAX_IMAGES} screenshots.`});
    const id=randomUUID();await db.query('INSERT INTO pb_aar_images(id,guild_id,battle_id,position,mime,bytes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,guildId,battleId,Number(count?.last)+1,img.mime,img.bytes,userId(req)]);
    await bump(battleId);onImagesChanged?.(battleId);return payload(battleId);
  });
  app.delete('/v1/wosb/port-battles/:id/aar/images/:imageId',async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;if(!okId(req.params.id)||!okId(req.params.imageId))return reply.code(400).send({error:'invalid_image'});
    await db.query('DELETE FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2 AND id=$3',[guildId,String(req.params.id),String(req.params.imageId)]);await bump(String(req.params.id));onImagesChanged?.(String(req.params.id));return payload(String(req.params.id));
  });
  app.put('/v1/wosb/port-battles/:id/aar/images',async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;const battleId=String(req.params.id);if(!okId(battleId))return reply.code(400).send({error:'invalid_battle'});
    const ids=(Array.isArray(req.body?.order)?req.body.order:[]).map(String).filter(okId);
    for(const [i,id] of ids.entries())await db.query('UPDATE pb_aar_images SET position=$4 WHERE guild_id=$1 AND battle_id=$2 AND id=$3',[guildId,battleId,id,i]);
    await bump(battleId);onImagesChanged?.(battleId);return payload(battleId);
  });

  // Swap one captain in the fleet for someone else: another signup, a Discord member, or a name-only guest.
  // The newcomer takes over the role and any Horn / Gold Flare duty; the original stays signed up, out of the fleet.
  app.post('/v1/wosb/port-battles/:id/aar/swap',async(req:any,reply:any)=>{
    if(!await pbManager(req,reply))return;const battleId=String(req.params.id),b=req.body??{};if(!okId(battleId)||!okId(b.outSignupId))return reply.code(400).send({error:'invalid_swap'});
    const incoming=b.in??{};const tx=await pool.connect();let committed=false;
    try{
      await tx.query('BEGIN');
      const battle=(await tx.query('SELECT id FROM pb_battles WHERE guild_id=$1 AND id=$2 FOR UPDATE',[guildId,battleId])).rows[0];if(!battle)return reply.code(404).send({error:'battle_not_found'});
      const out=(await tx.query('SELECT * FROM pb_signups WHERE guild_id=$1 AND battle_id=$2 AND id=$3',[guildId,battleId,b.outSignupId])).rows[0];
      if(!out||!inFleet(out))return reply.code(409).send({error:'not_in_fleet',message:'That captain is not in the fleet any more.'});
      let target:any=null;
      if(incoming.signupId){if(!okId(incoming.signupId))return reply.code(400).send({error:'invalid_swap'});target=(await tx.query('SELECT * FROM pb_signups WHERE guild_id=$1 AND battle_id=$2 AND id=$3',[guildId,battleId,incoming.signupId])).rows[0];if(!target)return reply.code(404).send({error:'signup_not_found'});}
      else if(incoming.userId||incoming.name){
        const uid=incoming.userId?String(incoming.userId):null,name=String(incoming.name??'').trim().slice(0,100);
        if(uid&&!/^\d{15,22}$/.test(uid))return reply.code(400).send({error:'invalid_member'});if(!name)return reply.code(400).send({error:'name_required',message:'Enter the replacement captain.'});
        target=(await tx.query(uid?'SELECT * FROM pb_signups WHERE battle_id=$1 AND user_id=$2':'SELECT * FROM pb_signups WHERE battle_id=$1 AND guest_name=$2',[battleId,uid??name])).rows[0];
        if(!target){const id=randomUUID();await tx.query(`INSERT INTO pb_signups(id,battle_id,guild_id,user_id,guest_name,display_name,ships,preferred_ships,signup_status,guild_tag) VALUES($1,$2,$3,$4,$5,$6,'[]','[]','ATTENDING',$7)`,[id,battleId,guildId,uid,uid?null:name,name,uid?'BOM':'GUEST']);target=(await tx.query('SELECT * FROM pb_signups WHERE id=$1',[id])).rows[0];}
      }else return reply.code(400).send({error:'replacement_required',message:'Choose who replaces them.'});
      if(target.id===out.id)return reply.code(400).send({error:'same_captain',message:'Pick a different captain.'});
      if(inFleet(target))return reply.code(409).send({error:'already_in_fleet',message:`${target.display_name} is already in the fleet.`});
      const snap=(x:any)=>({confirmed_ship:x.confirmed_ship,fleet_pending:x.fleet_pending,horn_duty:x.horn_duty,flare_duty:x.flare_duty,signup_status:x.signup_status});
      await tx.query(`UPDATE pb_signups SET confirmed_ship=NULL,fleet_pending=FALSE,horn_duty=NULL,flare_duty=NULL,formation=NULL,commander_duty=NULL,assignment_version=assignment_version+1,updated_at=now() WHERE id=$1`,[out.id]);
      await tx.query(`UPDATE pb_signups SET confirmed_ship=$2,fleet_pending=$3,horn_duty=$4,flare_duty=$5,signup_status=CASE WHEN signup_status IN('WAITLIST','TENSIONING') THEN 'ATTENDING' ELSE signup_status END,assignment_version=assignment_version+1,updated_at=now() WHERE id=$1`,[target.id,out.confirmed_ship,out.fleet_pending,out.horn_duty,out.flare_duty]);
      for(const [s,after] of [[out,{...snap(out),confirmed_ship:null,fleet_pending:false,horn_duty:null,flare_duty:null,swapped_for:target.id}],[target,{...snap(target),confirmed_ship:out.confirmed_ship,fleet_pending:out.fleet_pending,horn_duty:out.horn_duty,flare_duty:out.flare_duty,swapped_in_for:out.id}]] as const)
        await tx.query(`INSERT INTO pb_assignment_events(id,guild_id,battle_id,signup_id,actor_id,action,before_state,after_state,notified_at,notification_error) VALUES($1,$2,$3,$4,$5,'AAR_SWAP',$6::jsonb,$7::jsonb,now(),'aar_swap')`,[randomUUID(),guildId,battleId,s.id,userId(req),JSON.stringify(snap(s)),JSON.stringify(after)]);
      if((await tx.query('SELECT 1 FROM pb_battle_reviews WHERE battle_id=$1 AND report_submitted_at IS NOT NULL',[battleId])).rowCount)await syncAttendanceFromFleet(tx,guildId,battleId,userId(req));
      await tx.query('COMMIT');committed=true;
    }finally{if(!committed)await tx.query('ROLLBACK').catch(()=>{});tx.release();}
    await bump(battleId);
    return payload(battleId);
  });
}
