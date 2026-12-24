import {getOpenAIKey,openAICredentialStatus,saveOpenAIKey,removeOpenAIKey} from '@bom/db';
import {db,oneOrNone,many} from '@bom/db';
import {RULE_LIMITS,toRule} from '@bom/shared';
import {z} from 'zod';
const snow=z.string().regex(/^\d{15,22}$/).nullable();
export function registerCommunityRoutes(app:any,{guildId,requireAdmin,userId}:any){
 app.get('/v1/community/openai',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;return openAICredentialStatus();});
 app.put('/v1/community/openai',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;const key=req.body?.key;if(typeof key!=='string'||key.trim().length<20||key.length>512||/\s/.test(key.trim()))return reply.code(400).send({error:'Enter a valid OpenAI API key.'});try{await saveOpenAIKey(key.trim(),userId(req));return openAICredentialStatus();}catch{return reply.code(503).send({error:'Secure storage needs a stable CREDENTIAL_ENCRYPTION_KEY or INTERNAL_API_TOKEN of at least 32 characters in both API and controller.'});}});
 app.delete('/v1/community/openai',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;await removeOpenAIKey();return openAICredentialStatus();});
 app.post('/v1/community/openai/test',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;const key=await getOpenAIKey().catch(()=>null);if(!key)return reply.code(409).send({error:'No readable API key configured.'});try{const base=(process.env.OPENAI_API_BASE_URL?.trim()||'https://api.openai.com/v1').replace(/\/$/,'');const r=await fetch(base+'/models',{headers:{authorization:`Bearer ${key}`},signal:AbortSignal.timeout(10000)});return {ok:r.ok,status:r.status,message:r.ok?'OpenAI accepted the key. Model access and billing still depend on your project.':'OpenAI rejected the connection. Check the key and project permissions.'};}catch{return reply.code(502).send({error:'OpenAI connection unavailable.'});}});
 app.get('/v1/community/settings',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;await db.query('INSERT INTO community_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING',[guildId]);return oneOrNone('SELECT * FROM community_settings WHERE guild_id=$1',[guildId]);});
 app.put('/v1/community/settings',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;const b=z.object({revision:z.number().int(),ask_enabled:z.boolean(),ask_channel_id:snow,assistance_role_id:snow,no_role_id:snow,correction_role_id:snow,trade_rules:z.array(z.string().trim().min(1).max(900)).max(40)}).parse(req.body);if(b.ask_enabled&&(!b.ask_channel_id||!b.assistance_role_id))return reply.code(400).send({error:'ask_channel_and_assistance_role_required'});const r=await db.query(`UPDATE community_settings SET ask_enabled=$2,ask_channel_id=$3,assistance_role_id=$4,no_role_id=$5,correction_role_id=$6,trade_rules=$7::jsonb,revision=revision+1,updated_by=$8,updated_at=now() WHERE guild_id=$1 AND revision=$9`,[guildId,b.ask_enabled,b.ask_channel_id,b.assistance_role_id,b.no_role_id,b.correction_role_id,JSON.stringify(b.trade_rules),userId(req),b.revision]);if(!r.rowCount)return reply.code(409).send({error:'settings_changed_reload'});return {ok:true};});
 const L=RULE_LIMITS,rule=z.object({title:z.string().trim().min(1,'Every rule needs a title.').max(L.title),summary:z.string().trim().max(L.summary).default(''),details:z.string().trim().max(L.details).default('')});
 app.get('/v1/community/rules',async(req:any,reply:any)=>{
  if(await requireAdmin(req,reply)!==true)return;
  await db.query('INSERT INTO community_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING',[guildId]);
  const s=await oneOrNone<any>('SELECT rules_title,rules_intro,rules,rules_channel_id,rules_revision,rules_message_ids FROM community_settings WHERE guild_id=$1',[guildId]);
  return {title:s.rules_title,intro:s.rules_intro,rules:(s.rules??[]).map(toRule),channelId:s.rules_channel_id,revision:s.rules_revision,posted:(s.rules_message_ids??[]).length>0};
 });
 app.put('/v1/community/rules',async(req:any,reply:any)=>{
  if(await requireAdmin(req,reply)!==true)return;
  const b=z.object({revision:z.number().int(),title:z.string().trim().max(L.panelTitle),intro:z.string().trim().max(L.intro),channelId:snow,rules:z.array(rule).max(L.rules)}).parse(req.body);
  const r=await db.query('UPDATE community_settings SET rules_title=$2,rules_intro=$3,rules=$4::jsonb,rules_channel_id=$5,rules_revision=rules_revision+1,updated_by=$6,updated_at=now() WHERE guild_id=$1 AND rules_revision=$7',[guildId,b.title||'Server Rules',b.intro,JSON.stringify(b.rules),b.channelId,userId(req),b.revision]);
  if(!r.rowCount)return reply.code(409).send({error:'rules_changed',message:'Someone else changed the rules in the meantime. Reload the page to see them.'});
  return {ok:true,revision:b.revision+1};
 });
 app.get('/v1/community/corrections',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;return many('SELECT * FROM ask_corrections WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 100',[guildId]);});
 // Corrections are applied by the controller under a transaction; the dashboard queues a review decision.
 app.post('/v1/community/corrections/:id/decision',async(req:any,reply:any)=>{if(await requireAdmin(req,reply)!==true)return;const b=z.object({approve:z.boolean()}).parse(req.body);const r=await db.query(`UPDATE ask_corrections SET status=$3,reviewed_by=$4 WHERE guild_id=$1 AND id=$2 AND status='PENDING'`,[guildId,String(req.params.id),b.approve?'QUEUED':'DECLINED',userId(req)]);return {ok:Boolean(r.rowCount)};});
}
