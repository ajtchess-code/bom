import {randomUUID} from "node:crypto";
import {db,many,oneOrNone,pool} from "@bom/db";
import {hasDashboardAdminAccess} from "./authz.js";

export function canDeletePrepReviewSession(createdBy:string|null|undefined,actorId:string,isAdmin:boolean){
  return Boolean(isAdmin||(createdBy&&String(createdBy)===String(actorId)));
}

/** A player can keep this many battle preps. Anything not saved is temporary. */
export const SAVED_PREPS=5;
const TEMPORARY="24 hours",UNTOUCHED="3 months";
/** Removes temporary preps a day after they were last used, and saved ones after three months without use. VOD reviews stay. */
export async function clearOldPreps(guildId:string){
  const r=await db.query(`DELETE FROM prep_review_sessions WHERE guild_id=$1 AND kind='PREP' AND touched_at<now()-(CASE WHEN saved THEN interval '${UNTOUCHED}' ELSE interval '${TEMPORARY}' END)`,[guildId]);
  return r.rowCount??0;
}
const prepLimit={error:"prep_limit",message:`You already have ${SAVED_PREPS} saved preps. Delete one to save another.`};
/** Marks a prep as saved if its owner still has room. The lock keeps two quick saves from both taking the last place. */
async function keepPrep(tx:{query:(sql:string,args:any[])=>Promise<any>},guildId:string,id:string,owner:string){
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`prep:${guildId}:${owner}`]);
  const n=(await tx.query(`SELECT count(*)::int n FROM prep_review_sessions WHERE guild_id=$1 AND kind='PREP' AND saved AND created_by=$2 AND id<>$3`,[guildId,owner,id])).rows[0];
  if(Number(n.n)>=SAVED_PREPS)return false;
  await tx.query("UPDATE prep_review_sessions SET saved=true WHERE guild_id=$1 AND id=$2",[guildId,id]);
  return true;
}

type RegisterOpts={guildId:string;requireMember:(req:any,reply:any)=>Promise<any>;userId:(req:any)=>string};

type Port={name:string;rate:string;size:number;mapFile:string|null};
export const PREP_REVIEW_PORTS:Port[]=[
  {name:"Aruba",rate:"2nd Rate",size:20,mapFile:"aruba-ii.webp"},
  {name:"Bord Radel",rate:"1st Rate",size:20,mapFile:"bord-radel.webp"},
  {name:"Bridgetown",rate:"1st Rate",size:20,mapFile:"bridgetown-i.webp"},
  {name:"Charleston",rate:"1st Rate",size:15,mapFile:"charlston.webp"},
  {name:"Cursed City",rate:"3rd Rate",size:15,mapFile:"cursed-city.webp"},
  {name:"Devios",rate:"1st Rate",size:15,mapFile:"devios.webp"},
  {name:"Everston",rate:"2nd Rate",size:40,mapFile:"everstone.webp"},
  {name:"Fiji",rate:"6th Rate",size:15,mapFile:null},
  {name:"Gelbion",rate:"3rd Rate",size:20,mapFile:"gelbion-iii.webp"},
  {name:"Gray Island",rate:"1st Rate",size:10,mapFile:"gray-island.webp"},
  {name:"La Navidad",rate:"1st Rate",size:40,mapFile:"la-navidad.webp"},
  {name:"Laguna Blanco",rate:"1st Rate",size:20,mapFile:"laguna-i.webp"},
  {name:"Los Catuano",rate:"6th Rate",size:15,mapFile:null},
  {name:"Masadora",rate:"1st Rate",size:10,mapFile:"massadora.webp"},
  {name:"Nevis",rate:"1st Rate",size:20,mapFile:"nevis-i.webp"},
  {name:"Nisogora",rate:"3rd Rate",size:10,mapFile:"nisogora.webp"},
  {name:"North Bastion",rate:"4th Rate",size:15,mapFile:null},
  {name:"Northside",rate:"5th Rate",size:20,mapFile:"north-side-v.webp"},
  {name:"Oneg",rate:"2nd Rate",size:10,mapFile:null},
  {name:"San Cristobel",rate:"4th Rate",size:20,mapFile:"san-christobel-iv.webp"},
  {name:"San Martinas",rate:"1st Rate",size:15,mapFile:"san-martinas.webp"},
  {name:"Severoangelsk",rate:"4th Rate",size:20,mapFile:"severo-angelsk-iv.webp"},
  {name:"South Bastion",rate:"5th Rate",size:20,mapFile:"south-bastion-v.webp"},
  {name:"Thermopylae",rate:"1st Rate",size:20,mapFile:"thermopylae.webp"},
  {name:"West Bastion",rate:"1st Rate",size:20,mapFile:"west-bastion.webp"}
];

const json=(v:any,f:any)=>{if(v==null)return f;if(typeof v==="string")try{return JSON.parse(v);}catch{return f;}return v;};
const cleanKind=(v:any)=>String(v??"").toUpperCase()==="REVIEW"?"REVIEW":"PREP";
const portByName=(v:any)=>PREP_REVIEW_PORTS.find(p=>p.name.toLowerCase()===String(v??"").trim().toLowerCase())??PREP_REVIEW_PORTS[0];
const safeUrl=(v:any)=>{const s=String(v??"").trim().slice(0,2000);if(!s)return null;try{const u=new URL(s);return ["http:","https:"].includes(u.protocol)?u.toString():null;}catch{return null;}};
const title=(v:any,kind:string,port:string)=>String(typeof v==="string"?v:`${kind==="PREP"?"Prep":"Review"} · ${port}`).trim().slice(0,160)||`${kind} · ${port}`;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tooMany={error:"too_many_annotations",message:"That is more than 1,000 drawings. Erase a few and try again."};
const gone={error:"not_found",message:"That one no longer exists. Preps that aren't saved are deleted after a day."};
const compactSession=(r:any)=>({...r,drawing:json(r.drawing,[]),map_drawing:json(r.map_drawing,[]),view_state:json(r.view_state,{})});

export function registerPrepReviewRoutes(app:any,opts:RegisterOpts){
  const {guildId,requireMember,userId}=opts;
  const clear=()=>void clearOldPreps(guildId).catch(err=>app.log.warn({err},"old preps could not be cleared"));
  const timer=setInterval(clear,3_600_000);timer.unref();app.addHook("onClose",async()=>clearInterval(timer));setTimeout(clear,60_000).unref();
  app.get("/v1/prep-review/bootstrap",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const me=userId(req);
    // Your own preps, everyone's saved ones, and all reviews. Other people's temporary preps are only reachable by link.
    const sessions=(await many<any>(`SELECT s.id,s.kind,s.title,s.port_name,s.video_url,s.version,s.saved,s.created_by,s.updated_by,s.created_at,s.updated_at,s.created_by=$2 AS mine,coalesce(p.display_name,p.captain_name) AS owner_name FROM prep_review_sessions s LEFT JOIN member_profiles p ON p.guild_id=s.guild_id AND p.user_id=s.created_by WHERE s.guild_id=$1 AND (s.kind='REVIEW' OR s.saved OR s.created_by=$2) ORDER BY (s.created_by=$2) DESC,s.updated_at DESC LIMIT 200`,[guildId,me]));
    return {ports:PREP_REVIEW_PORTS.map(p=>({...p,mapUrl:p.mapFile?`/prep-review/maps/${p.mapFile}`:null,archivedMap:Boolean(p.mapFile)})),sessions,me,limit:SAVED_PREPS};
  });
  app.get("/v1/prep-review/sessions/:id",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    if(!UUID.test(String(req.params.id)))return reply.code(404).send(gone);
    // Opening a prep counts as using it.
    const row=(await db.query(`UPDATE prep_review_sessions SET touched_at=now() WHERE guild_id=$1 AND id=$2 RETURNING *`,[guildId,String(req.params.id)])).rows[0];if(!row)return reply.code(404).send(gone);return compactSession(row);
  });
  app.post("/v1/prep-review/sessions",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),kind=cleanKind(req.body?.kind),port=portByName(req.body?.portName);const id=randomUUID(),t=title(req.body?.title,kind,port.name),video=kind==="REVIEW"?safeUrl(req.body?.videoUrl):null;
    const drawing=Array.isArray(req.body?.drawing)?req.body.drawing:[],mapDrawing=Array.isArray(req.body?.mapDrawing)?req.body.mapDrawing:[],view=req.body?.viewState&&typeof req.body.viewState==="object"?req.body.viewState:{};
    if(drawing.length>1000||mapDrawing.length>1000)return reply.code(400).send(tooMany);
    const tx=await pool.connect();let committed=false;
    try{
      await tx.query("BEGIN");
      const row=(await tx.query(`INSERT INTO prep_review_sessions(id,guild_id,kind,title,port_name,map_key,video_url,drawing,map_drawing,view_state,created_by,updated_by,saved) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$11,$12) RETURNING *`,[id,guildId,kind,t,port.name,port.mapFile,video,JSON.stringify(drawing),JSON.stringify(mapDrawing),JSON.stringify(view),uid,kind==="REVIEW"])).rows[0];
      // "Save a copy" of someone else's prep: the copy is saved straight away.
      if(kind==="PREP"&&req.body?.save===true){if(!await keepPrep(tx,guildId,id,uid))return reply.code(409).send(prepLimit);row.saved=true;}
      await tx.query("COMMIT");committed=true;return compactSession(row);
    }finally{if(!committed)await tx.query("ROLLBACK").catch(()=>{});tx.release();}
  });
  app.put("/v1/prep-review/sessions/:id",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),id=String(req.params.id),expected=Number(req.body?.version);
    const tx=await pool.connect();let committed=false;
    try{
      await tx.query("BEGIN");
      const current=(await tx.query(`SELECT * FROM prep_review_sessions WHERE guild_id=$1 AND id=$2 FOR UPDATE`,[guildId,id])).rows[0];
      if(!current){await tx.query("ROLLBACK");return reply.code(404).send(gone);}
      // A draft keeps a temporary prep up to date while its owner draws, without a step in its history.
      const mine=String(current.created_by)===uid,draft=req.body?.draft===true;
      if(!current.saved&&!mine){await tx.query("ROLLBACK");return reply.code(403).send({error:"not_yours",message:"This prep belongs to someone else. Save a copy to keep your changes."});}
      if(draft&&current.saved){await tx.query("ROLLBACK");return reply.code(409).send({error:"already_saved"});}
      if(!Number.isFinite(expected)||expected!==Number(current.version)){await tx.query("ROLLBACK");return reply.code(409).send({error:"version_conflict",current:compactSession(current)});}
      const kind=cleanKind(current.kind),port=portByName(req.body?.portName??current.port_name),drawing=Array.isArray(req.body?.drawing)?req.body.drawing:json(current.drawing,[]),mapDrawing=Array.isArray(req.body?.mapDrawing)?req.body.mapDrawing:json(current.map_drawing,[]),viewState=req.body?.viewState&&typeof req.body.viewState==="object"?req.body.viewState:json(current.view_state,{}),video=kind==="REVIEW"?safeUrl(req.body?.videoUrl??current.video_url):null,t=title(req.body?.title??current.title,kind,port.name),next=expected+1;
      if(drawing.length>1000||mapDrawing.length>1000){await tx.query("ROLLBACK");return reply.code(400).send(tooMany);}
      if(!draft&&!current.saved&&!await keepPrep(tx,guildId,id,uid)){await tx.query("ROLLBACK");return reply.code(409).send(prepLimit);}
      if(!draft)await tx.query(`INSERT INTO prep_review_revisions(id,session_id,guild_id,version,snapshot,actor_id) VALUES($1,$2,$3,$4,$5::jsonb,$6)`,[randomUUID(),id,guildId,expected,JSON.stringify({kind:current.kind,title:current.title,portName:current.port_name,mapKey:current.map_key,videoUrl:current.video_url,drawing:json(current.drawing,[]),mapDrawing:json(current.map_drawing,[]),viewState:json(current.view_state,{})}),uid]);
      const upd=await tx.query(`UPDATE prep_review_sessions SET kind=$1,title=$2,port_name=$3,map_key=$4,video_url=$5,drawing=$6::jsonb,map_drawing=$7::jsonb,view_state=$8::jsonb,version=$9,updated_by=$10,updated_at=CURRENT_TIMESTAMP,touched_at=CURRENT_TIMESTAMP WHERE guild_id=$11 AND id=$12 AND version=$13 RETURNING *`,[kind,t,port.name,port.mapFile,video,JSON.stringify(drawing),JSON.stringify(mapDrawing),JSON.stringify(viewState),next,uid,guildId,id,expected]);
      if(!upd.rowCount){await tx.query("ROLLBACK");const latest=await oneOrNone<any>(`SELECT * FROM prep_review_sessions WHERE guild_id=$1 AND id=$2`,[guildId,id]);return reply.code(409).send({error:"version_conflict",current:latest?compactSession(latest):null});}
      await tx.query(`DELETE FROM prep_review_revisions WHERE id IN (SELECT id FROM prep_review_revisions WHERE session_id=$1 ORDER BY created_at DESC OFFSET 50)`,[id]);
      await tx.query("COMMIT");committed=true;
      return compactSession(upd.rows[0]);
    }finally{if(!committed)await tx.query("ROLLBACK").catch(()=>{});tx.release();}
  });
  app.get("/v1/prep-review/sessions/:id/revisions",async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;return {revisions:await many<any>(`SELECT id,version,actor_id,created_at FROM prep_review_revisions WHERE guild_id=$1 AND session_id=$2 ORDER BY created_at DESC LIMIT 50`,[guildId,String(req.params.id)])};});
  app.post("/v1/prep-review/sessions/:id/restore/:revisionId",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),id=String(req.params.id),rev=await oneOrNone<any>(`SELECT * FROM prep_review_revisions WHERE guild_id=$1 AND session_id=$2 AND id=$3`,[guildId,id,String(req.params.revisionId)]),current=await oneOrNone<any>(`SELECT * FROM prep_review_sessions WHERE guild_id=$1 AND id=$2`,[guildId,id]);if(!rev||!current)return reply.code(404).send({error:"not_found"});const s=json(rev.snapshot,{}),port=portByName(s.portName??current.port_name),next=Number(current.version)+1;await db.query(`UPDATE prep_review_sessions SET kind=$1,title=$2,port_name=$3,map_key=$4,video_url=$5,drawing=$6::jsonb,map_drawing=$7::jsonb,view_state=$8::jsonb,version=$9,updated_by=$10,updated_at=CURRENT_TIMESTAMP,touched_at=CURRENT_TIMESTAMP WHERE guild_id=$11 AND id=$12`,[cleanKind(s.kind),title(s.title,s.kind,port.name),port.name,port.mapFile,safeUrl(s.videoUrl),JSON.stringify(s.drawing??[]),JSON.stringify(s.mapDrawing??[]),JSON.stringify(s.viewState??{}),next,uid,guildId,id]);return compactSession(await oneOrNone<any>(`SELECT * FROM prep_review_sessions WHERE guild_id=$1 AND id=$2`,[guildId,id]));
  });
  app.delete("/v1/prep-review/sessions/:id",async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const uid=userId(req),id=String(req.params.id);
    const row=await oneOrNone<any>(`SELECT created_by FROM prep_review_sessions WHERE guild_id=$1 AND id=$2`,[guildId,id]);
    if(!row)return reply.code(404).send({error:"not_found"});
    const isAdmin=String(row.created_by??"")===uid?false:await hasDashboardAdminAccess(uid);
    if(!canDeletePrepReviewSession(row.created_by,uid,isAdmin))return reply.code(403).send({error:"forbidden",message:"Only the person who made it or an admin can delete this."});
    await db.query(`DELETE FROM prep_review_sessions WHERE guild_id=$1 AND id=$2`,[guildId,id]);
    return {ok:true};
  });
}
