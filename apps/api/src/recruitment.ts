import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {db,many,oneOrNone,finishApplication,pool} from '@bom/db';
import {messageText} from '@bom/shared';
import {discordAccess,discordContext,hasDashboardAdminAccess} from './authz.js';

const token=process.env.DISCORD_BOT_TOKEN??'';
const apiBase='https://discord.com/api/v10';
const botHeaders={Authorization:`Bot ${token}`};

const VOUCH_ROLE=process.env.VOUCH_ROLE_ID||'1279444726277341184';
// Members who can vouch may read an application, but not write, react or start threads in it.
const VOUCH_ALLOW=String(1024+65536),VOUCH_DENY=String(64+2048+2**35+2**36+2**38);

function json<T=any>(v:any,fallback:T):T{if(v==null)return fallback;try{return typeof v==='string'?JSON.parse(v):v;}catch{return fallback;}}
function clean(v:any,max=2000){return String(v??'').trim().slice(0,max);}
async function discord(path:string,init:RequestInit={}){const headers=new Headers(botHeaders);if(init.body&&!headers.has('content-type'))headers.set('content-type','application/json');const r=await fetch(`${apiBase}${path}`,{...init,headers,signal:AbortSignal.timeout(15_000)});const text=await r.text();let body:any=null;try{body=text?JSON.parse(text):null;}catch{body=text;}if(!r.ok){const e:any=new Error(body?.message??`Discord request failed (${r.status})`);e.status=r.status;e.body=body;throw e;}return body;}

async function settings(guildId:string){await db.query(`INSERT INTO recruitment_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING`,[guildId]);await seedResponses(guildId);return oneOrNone<any>(`SELECT * FROM recruitment_settings WHERE guild_id=$1`,[guildId]);}
async function seedResponses(guildId:string){
  if(await oneOrNone<any>(`SELECT 1 AS x FROM recruitment_canned_responses WHERE guild_id=$1 LIMIT 1`,[guildId]))return;
  const rows=[
    ['We are reviewing this','GENERAL','Thanks for applying to Band of Misfits. Your application is being reviewed now; no action is required from you.'],
    ['Request updated hours','APPLICANT INFORMATION','Could you upload a current screenshot showing your in-game hours? Once it is uploaded we will continue reviewing your application.'],
    ['Need IGN confirmation','APPLICANT INFORMATION','Please confirm the exact spelling of your current in-game captain name so we can continue the review.'],
    ['Need previous guild clarification','APPLICANT INFORMATION','Could you give us a little more context about your previous guild history and why you left?'],
    ['Interview availability','INTERVIEW','We would like to have an interview with you. Please let us know what times you are available.'],
    ['Application on hold','GENERAL','Your application is currently on hold. We will update you here when the review resumes.'],
  ];
  for(const [i,r] of rows.entries())await db.query(`INSERT INTO recruitment_canned_responses(id,guild_id,name,category,body,sort_order) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(guild_id,name) DO NOTHING`,[randomUUID(),guildId,...r,i*10]);
}
async function accessFor(userId:string,guildId:string){const [s,access,admin]=await Promise.all([settings(guildId),discordAccess(userId),hasDashboardAdminAccess(userId)]);const roles=new Set(access.roles??[]);const recruiterIds=json<string[]>(s?.recruiter_role_ids,[]);return {s,access,admin,reader:recruiterIds.some(r=>roles.has(String(r))),recruiter:admin||recruiterIds.some(r=>roles.has(String(r))),feedback:admin||recruiterIds.some(r=>roles.has(String(r)))||Boolean(s?.community_feedback_role_id&&roles.has(String(s.community_feedback_role_id)))};}
export function registerRecruitmentRoutes(app:any,{guildId,requireMember,requireAdmin,userId}:{guildId:string;requireMember:any;requireAdmin:any;userId:(req:any)=>string}){
  // Reading applications on the dashboard takes the Recruiter role itself. Everything else about them happens in Discord.
  app.get('/v1/recruitment/summary',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),a=await accessFor(uid,guildId);
    if(!a.reader){const mine=await oneOrNone<any>(`SELECT id,captain_name,status,ticket_channel_id FROM recruitment_applications WHERE guild_id=$1 AND user_id=$2 AND status<>'DRAFT' ORDER BY created_at DESC LIMIT 1`,[guildId,uid]);return {access:'applicant',application:mine};}
    return {access:'recruiter',guildId,applications:await many<any>(`SELECT a.id,a.user_id,a.captain_name,a.game_rank,a.language,a.status,a.submitted_at,a.closed_at,a.ticket_channel_id,coalesce(p.display_name,p.username) AS member_name,coalesce(d.display_name,d.username) AS decided_by
      FROM recruitment_applications a LEFT JOIN member_profiles p ON p.guild_id=a.guild_id AND p.user_id=a.user_id LEFT JOIN member_profiles d ON d.guild_id=a.guild_id AND d.user_id=a.decision_by
      WHERE a.guild_id=$1 AND a.status<>'DRAFT' ORDER BY (a.status IN ('ACCEPTED','DECLINED','WITHDRAWN','CLOSED')),coalesce(a.submitted_at,a.created_at) DESC LIMIT 1000`,[guildId])};
  });
  /** One application with its conversation: the stored transcript, or the channel itself while it is still open. */
  app.get('/v1/recruitment/applications/:id/transcript',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;if(!(await accessFor(userId(req),guildId)).reader)return reply.code(403).send({error:'recruiter_required',message:'Only recruiters can read applications.'});
    const id=String(req.params.id);if(!z.string().uuid().safeParse(id).success)return reply.code(404).send({error:'application_not_found',message:'This application no longer exists.'});
    const row=await oneOrNone<any>(`SELECT id,user_id,captain_name,game_rank,timezone,why_bom,pb_experience,previous_guilds,activity_expectation,extra,language,status,decision_reason,submitted_at,closed_at,ticket_channel_id FROM recruitment_applications WHERE guild_id=$1 AND id=$2 AND status<>'DRAFT'`,[guildId,id]);
    if(!row)return reply.code(404).send({error:'application_not_found',message:'This application no longer exists.'});
    const [job,vouches,earlier]=await Promise.all([
      oneOrNone<any>('SELECT transcript,transcript_state FROM recruitment_completion_jobs WHERE application_id=$1',[id]),
      many<any>(`SELECT f.kind,f.note,f.created_at,coalesce(p.display_name,p.username,'A member') AS name FROM recruitment_applicant_feedback f LEFT JOIN member_profiles p ON p.guild_id=$2 AND p.user_id=f.author_id WHERE f.application_id=$1 ORDER BY f.created_at`,[id,guildId]),
      many<any>(`SELECT id,status,submitted_at FROM recruitment_applications WHERE guild_id=$1 AND user_id=$2 AND id<>$3 AND status<>'DRAFT' ORDER BY created_at DESC LIMIT 10`,[guildId,row.user_id,id])]);
    let raw:any[]=json<any[]>(job?.transcript,[]).map(m=>({id:m.id,at:m.at,author:{id:m.author?.id,name:m.author?.name,bot:Boolean(m.author?.bot)},text:messageText(m),files:m.attachments??[]})),problem:string|null=null;
    if(job?.transcript_state!=='COMPLETE'&&row.ticket_channel_id){
      try{
        raw=[];
        for(let before='';raw.length<1000;){
          const batch:any[]=await discord(`/channels/${row.ticket_channel_id}/messages?limit=100${before?`&before=${before}`:''}`);
          raw.push(...batch.map(m=>({id:m.id,at:m.timestamp,author:{id:m.author?.id,name:m.author?.global_name??m.author?.username,bot:Boolean(m.author?.bot)},text:messageText(m),files:(m.attachments??[]).map((f:any)=>({name:f.filename,url:f.url}))})));
          if(batch.length<100)break;before=batch.at(-1).id;
        }
      }catch(e:any){problem=e.status===404?'The Discord channel of this application no longer exists.':'Discord did not answer. Try again in a moment.';}
    }
    const messages=raw.filter(m=>m.text||m.files.length).sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
    return {application:row,guildId,messages,problem,vouches,earlier};
  });

  app.post('/v1/recruitment/applications/:id/decision',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),a=await accessFor(uid,guildId);
    const b=z.object({decision:z.enum(['ACCEPT','DECLINE','CLOSE']),reason:z.string().trim().min(1).max(3000),targetGuild:z.enum(['BOM','BoM']).optional()}).parse(req.body??{});
    if(b.decision==='ACCEPT'?!a.admin:!a.recruiter)return reply.code(403).send({error:'decision_permission_required'});
    const row=await finishApplication({guildId,id:String(req.params.id),actorId:uid,status:b.decision==='ACCEPT'?'ACCEPTED':b.decision==='DECLINE'?'DECLINED':'CLOSED',reason:b.reason,targetGuild:b.targetGuild,bypass:b.decision==='ACCEPT'});
    return {ok:true,status:row.status,completion:'QUEUED'};
  });

  app.get('/v1/recruitment/responses',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;const uid=userId(req),a=await accessFor(uid,guildId);if(!a.recruiter)return reply.code(403).send({error:'recruiter_required'});return many<any>(`SELECT * FROM recruitment_canned_responses WHERE guild_id=$1 ORDER BY category,sort_order,name`,[guildId]);});
  app.post('/v1/recruitment/responses',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const uid=userId(req),b=z.object({name:z.string().trim().min(1).max(100),category:z.string().trim().min(1).max(80).default('GENERAL'),body:z.string().trim().min(1).max(1800),enabled:z.boolean().optional(),sortOrder:z.number().int().min(0).max(10000).optional()}).parse(req.body??{});const id=randomUUID();await db.query(`INSERT INTO recruitment_canned_responses(id,guild_id,name,category,body,enabled,sort_order,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)`,[id,guildId,b.name,b.category,b.body,b.enabled??true,b.sortOrder??100,uid]);return {ok:true,id};});
  app.put('/v1/recruitment/responses/:id',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const uid=userId(req),b=z.object({name:z.string().trim().min(1).max(100),category:z.string().trim().min(1).max(80),body:z.string().trim().min(1).max(1800),enabled:z.boolean(),sortOrder:z.number().int().min(0).max(10000)}).parse(req.body??{});await db.query(`UPDATE recruitment_canned_responses SET name=$3,category=$4,body=$5,enabled=$6,sort_order=$7,updated_by=$8,updated_at=NOW() WHERE guild_id=$1 AND id=$2`,[guildId,String(req.params.id),b.name,b.category,b.body,b.enabled,b.sortOrder,uid]);return {ok:true};});
  app.delete('/v1/recruitment/responses/:id',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;await db.query(`DELETE FROM recruitment_canned_responses WHERE guild_id=$1 AND id=$2`,[guildId,String(req.params.id)]);return {ok:true};});



  app.get('/v1/recruitment/discord-context',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;return {discord:await discordContext(true)};});
  app.get('/v1/recruitment/settings',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const [s,ctx,responses]=await Promise.all([settings(guildId),discordContext(),many<any>(`SELECT * FROM recruitment_canned_responses WHERE guild_id=$1 ORDER BY category,sort_order,name`,[guildId])]);return {...s,recruiter_role_ids:json(s?.recruiter_role_ids,[]),trial_voter_role_ids:json(s?.trial_voter_role_ids,[]),discord:ctx,responses};});
  app.put('/v1/recruitment/settings',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;const uid=userId(req),b=z.object({cleanupDelaySeconds:z.number().int().min(10).max(86400).optional(),archiveChannelId:z.string().nullable().optional(),enabled:z.boolean().optional(),ticketCategoryId:z.string().nullable().optional(),recruiterRoleIds:z.array(z.string()).max(20).optional(),applicantRoleId:z.string().nullable().optional(),trialRoleId:z.string().nullable().optional(),acceptedRoleId:z.string().nullable().optional(),acceptedSecondGuildRoleId:z.string().nullable().optional(),interviewVoiceCategoryId:z.string().nullable().optional(),communityFeedbackRoleId:z.string().nullable().optional(),trialVoterRoleIds:z.array(z.string()).max(20).optional(),applicationReapplyDays:z.number().int().min(0).max(3650).optional(),trialReapplyDays:z.number().int().min(0).max(3650).optional(),defaultTrialDays:z.number().int().min(1).max(90).optional(),midpointDay:z.number().int().min(1).max(90).optional(),screenshotRequired:z.boolean().optional(),autoCloseHours:z.number().int().min(0).max(8760).optional(),unclaimedReminderMinutes:z.number().int().min(0).max(10080).optional(),applicantReminderHours:z.number().int().min(0).max(720).optional(),anonymousVotes:z.boolean().optional()}).parse(req.body??{});await settings(guildId);const map:any={cleanupDelaySeconds:'cleanup_delay_seconds',archiveChannelId:'archive_channel_id',enabled:'enabled',ticketCategoryId:'ticket_category_id',recruiterRoleIds:'recruiter_role_ids',applicantRoleId:'applicant_role_id',trialRoleId:'trial_role_id',acceptedRoleId:'accepted_role_id',acceptedSecondGuildRoleId:'accepted_second_guild_role_id',interviewVoiceCategoryId:'interview_voice_category_id',communityFeedbackRoleId:'community_feedback_role_id',trialVoterRoleIds:'trial_voter_role_ids',applicationReapplyDays:'application_reapply_days',trialReapplyDays:'trial_reapply_days',defaultTrialDays:'default_trial_days',midpointDay:'midpoint_day',screenshotRequired:'screenshot_required',autoCloseHours:'auto_close_hours',unclaimedReminderMinutes:'unclaimed_reminder_minutes',applicantReminderHours:'applicant_reminder_hours',anonymousVotes:'anonymous_votes'};const sets:string[]=[],values:any[]=[guildId];for(const [k,col] of Object.entries(map)){if(!(k in b))continue;let v=(b as any)[k];const isJson=['recruiterRoleIds','trialVoterRoleIds'].includes(k);if(isJson)v=JSON.stringify(v??[]);values.push(v);sets.push(`${col}=$${values.length}${isJson?'::jsonb':''}`);}values.push(uid);sets.push(`updated_by=$${values.length}`,'updated_at=NOW()');if(sets.length)await db.query(`UPDATE recruitment_settings SET ${sets.join(',')} WHERE guild_id=$1`,values);return {ok:true};});
}
