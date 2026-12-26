/**
 * Guilds in the alliance. Each has a role, a [TAG] for nicknames, and a role connection that gives its
 * members the alliance role. Admins add and remove guilds; alliance leaders give their own guild's leader
 * and officer roles.
 */
import {randomUUID} from 'node:crypto';
import {db,many,oneOrNone,pool} from '@bom/db';
import {ALLIANCE} from '@bom/shared';
import {z} from 'zod';
import {checkAssignableRoles,discord} from './roleAssign.js';
import {invalidateAuthzCache} from './authz.js';
import {placeBelow} from './customization.js';
import {nicknameBase} from './prefixHygiene.js';
import {profiles,restoreLogos,setInvite,setLogo} from './allianceProfile.js';

type Guild={roleId:string;prefix:string};
const fail=(message:string,status=409)=>Object.assign(new Error(message),{statusCode:status});
const ids=(v:unknown):string[]=>{try{const x=typeof v==='string'?JSON.parse(v):v;return Array.isArray(x)?x.map(String):[];}catch{return [];}};
const tagOf=(prefix:string)=>prefix.replace(/^\[|\]$/g,'');
const nameOf=(m:any)=>String(m.nick??m.user?.global_name??m.user?.username??'Member');
const avatarOf=(m:any)=>m.user?.avatar?`https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64`:null;

async function everyone(guildId:string){
  const out:any[]=[];let after='0';
  for(let page=0;page<20;page++){const rows:any[]=await discord(`/guilds/${guildId}/members?limit=1000&after=${after}`);out.push(...rows);if(rows.length<1000)break;after=String(rows.at(-1).user.id);}
  return out;
}
const prefixes=async(guildId:string):Promise<Guild[]>=>(await many<any>(`SELECT role_id,prefix FROM guild_prefix_rules WHERE guild_id=$1`,[guildId])).map(r=>({roleId:String(r.role_id),prefix:String(r.prefix)}));
/** Guilds whose role leads to the alliance role. BOM's own guilds have a prefix, but not that connection. */
export async function allianceGuilds(guildId:string){
  const [rules,links]=await Promise.all([prefixes(guildId),many<any>(`SELECT source_role_id,destination_role_ids FROM role_connections WHERE guild_id=$1`,[guildId])]);
  const linked=new Set(links.filter(l=>ids(l.destination_role_ids).includes(ALLIANCE.member)).map(l=>String(l.source_role_id)));
  return rules.filter(r=>linked.has(r.roleId)).sort((a,b)=>a.prefix.localeCompare(b.prefix));
}

/** Who leaves the server with a guild, and who stays. `others` are the roles of all other guilds, BOM's included. */
export function whoLeaves({members,roleId,others,positions,botTop,ownerId}:{members:any[];roleId:string;others:Map<string,string>;positions:Map<string,number>;botTop:number;ownerId:string}){
  const leave:any[]=[],stay:{member:any;why:string}[]=[];
  for(const member of members){
    const roles:string[]=(member.roles??[]).map(String);if(!roles.includes(roleId))continue;
    const other=roles.find(r=>others.has(r));
    const why=member.user?.bot?'Is a bot':String(member.user?.id)===ownerId?'Owns the server':other?`Also in ${others.get(other)}`
      :Math.max(0,...roles.map(r=>positions.get(r)??0))>=botTop?"Has a role above the bot's":null;
    if(why)stay.push({member,why});else leave.push(member);
  }
  return {leave,stay};
}
let bot:string|null=null;
async function removalPlan(guildId:string,roleId:string){
  const guild=(await allianceGuilds(guildId)).find(g=>g.roleId===roleId);if(!guild)throw fail('This guild is not in the alliance.',404);
  bot??=String((await discord('/users/@me')).id);
  const [members,roles,server,me,rules,s]=await Promise.all([everyone(guildId),discord(`/guilds/${guildId}/roles`),discord(`/guilds/${guildId}`),discord(`/guilds/${guildId}/members/${bot}`),prefixes(guildId),oneOrNone<any>(`SELECT member_role_id,bom2_member_role_id,afk_role_id,bom2_afk_role_id,officer_role_ids FROM membership_settings WHERE guild_id=$1`,[guildId])]);
  const positions=new Map<string,number>(roles.map((r:any)=>[String(r.id),Number(r.position)])),others=new Map<string,string>();
  for(const id of [s?.member_role_id,s?.bom2_member_role_id,s?.afk_role_id,s?.bom2_afk_role_id,...ids(s?.officer_role_ids)])if(id)others.set(String(id),'BOM');
  for(const r of rules)others.set(r.roleId,r.prefix);
  others.delete(roleId);
  const botTop=Math.max(0,...(me.roles??[]).map((r:any)=>positions.get(String(r))??0));
  return {guild,rules,...whoLeaves({members,roleId,others,positions,botTop,ownerId:String(server.owner_id)})};
}

/** The new guild's role: a copy of the template, with the tag in its name. */
export function copyOf(template:any,templatePrefix:string,tag:string){
  const old=tagOf(templatePrefix),name=String(template.name);
  return {name:(old&&name.includes(old)?name.replace(old,tag):tag).slice(0,100),permissions:String(template.permissions??'0'),hoist:Boolean(template.hoist),mentionable:Boolean(template.mentionable),
    ...(template.colors?{colors:template.colors}:{color:Number(template.color??0)}),...(template.unicode_emoji?{unicode_emoji:template.unicode_emoji}:{})};
}
/** The port battle catalogue marks allied guilds too. Keep it in step when a guild joins or leaves. */
export async function markAllied(guildId:string,tag:string,allied:boolean){
  await db.query(`UPDATE pb_discord_settings SET guild_catalog=(SELECT COALESCE(jsonb_agg(CASE WHEN upper(g->>'tag')=upper($2::text) THEN g||jsonb_build_object('allied',$3::boolean) ELSE g END ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(guild_catalog) WITH ORDINALITY x(g,n))
    || CASE WHEN $3::boolean AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(guild_catalog) g WHERE upper(g->>'tag')=upper($2::text)) THEN jsonb_build_array(jsonb_build_object('tag',$2::text,'allied',true)) ELSE '[]'::jsonb END,updated_at=NOW()
    WHERE guild_id=$1 AND jsonb_typeof(guild_catalog)='array'`,[guildId,tag,allied]);
}
async function addGuild(guildId:string,actor:string,tag:string){
  const prefix=`[${tag}]`,[rules,roles]=await Promise.all([prefixes(guildId),discord(`/guilds/${guildId}/roles`)]);
  if(rules.some(r=>r.prefix.toLowerCase()===prefix.toLowerCase()))throw fail(`${prefix} is already in use.`);
  // If that guild has left, copy the highest guild that is still in the alliance.
  const allied=new Set((await allianceGuilds(guildId)).map(g=>g.roleId));
  const template=roles.find((r:any)=>String(r.id)===ALLIANCE.template)??roles.filter((r:any)=>allied.has(String(r.id))).sort((a:any,b:any)=>b.position-a.position)[0];
  if(!template)throw fail('There is no guild role left to copy.');
  if(!roles.some((r:any)=>String(r.id)===ALLIANCE.member))throw fail('The alliance role no longer exists.');
  const allowed=await checkAssignableRoles(guildId,actor,[String(template.id),ALLIANCE.member]);if(!allowed.ok)throw fail(allowed.message,allowed.status);
  const copy:any=copyOf(template,rules.find(r=>r.roleId===String(template.id))?.prefix??'',tag);
  if(roles.some((r:any)=>String(r.name).toLowerCase()===copy.name.toLowerCase()))throw fail(`A role named ${copy.name} already exists.`);
  if(template.icon){
    const r=await fetch(`https://cdn.discordapp.com/role-icons/${template.id}/${template.icon}.png?size=64`,{signal:AbortSignal.timeout(10_000)}).catch(()=>null);
    if(r?.ok)copy.icon=`data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
  }
  const reason=`${prefix} joined the alliance`,role=await discord(`/guilds/${guildId}/roles`,{method:'POST',body:JSON.stringify(copy),reason}),roleId=String(role.id);
  try{
    const moves=placeBelow(await discord(`/guilds/${guildId}/roles`),roleId,String(template.id));
    if(moves.length)await discord(`/guilds/${guildId}/roles`,{method:'PATCH',body:JSON.stringify(moves),reason});
    const tx=await pool.connect();
    try{
      await tx.query('BEGIN');
      await tx.query(`INSERT INTO guild_prefix_rules(guild_id,role_id,prefix,updated_by) VALUES($1,$2,$3,$4)`,[guildId,roleId,prefix,actor]);
      await tx.query(`INSERT INTO role_connections(guild_id,source_role_id,destination_role_ids,updated_by) VALUES($1,$2,$3::jsonb,$4)`,[guildId,roleId,JSON.stringify([ALLIANCE.member]),actor]);
      await tx.query(`INSERT INTO alliance_guild_log(id,guild_id,action,role_id,prefix,actor_id,status) VALUES($1,$2,'ADDED',$3,$4,$5,'DONE')`,[randomUUID(),guildId,roleId,prefix,actor]);
      await tx.query('COMMIT');
    }catch(e){await tx.query('ROLLBACK').catch(()=>{});throw e;}finally{tx.release();}
  }catch(e){
    // Leave nothing half made.
    await discord(`/guilds/${guildId}/roles/${roleId}`,{method:'DELETE',reason:'The new guild could not be set up'}).catch(()=>{});throw e;
  }
  await markAllied(guildId,tag,true).catch(e=>console.warn('[alliance] the guild catalogue was not updated',e.message));
  return {roleId,prefix,name:copy.name};
}

async function removeGuild(guildId:string,job:string,plan:Awaited<ReturnType<typeof removalPlan>>,approved:Set<string>){
  const {guild,leave,stay,rules}=plan,reason=`${guild.prefix} left the alliance`,gone:{id:string;name:string}[]=[],failed:string[]=[];
  const note=(status:string,problem:string|null=null)=>db.query(`UPDATE alliance_guild_log SET status=$2,removed=$3::jsonb,problem=$4,updated_at=NOW() WHERE id=$1`,[job,status,JSON.stringify(gone),problem]);
  try{
    // Only the people who were on the list that the admin confirmed.
    for(const m of leave.filter(m=>approved.has(String(m.user.id)))){
      try{await discord(`/guilds/${guildId}/members/${m.user.id}`,{method:'DELETE',reason});gone.push({id:String(m.user.id),name:nameOf(m)});}
      catch(e:any){if(e.status!==404)failed.push(nameOf(m));}
      await note('RUNNING');
    }
    // The role is the only record of who is left, so it stays until everyone could be removed.
    if(failed.length)return void await note('FAILED',`Could not remove ${failed.slice(0,10).join(', ')}${failed.length>10?` and ${failed.length-10} more`:''}. The role was kept, so you can try again.`);
    const now=await everyone(guildId),known=new Set([...approved,...stay.map(x=>String(x.member.user.id))]),late=now.filter(m=>(m.roles??[]).includes(guild.roleId)&&!known.has(String(m.user.id)));
    if(late.length)return void await note('FAILED',`${late.map(nameOf).slice(0,10).join(', ')} got the role in the meantime. The role was kept, so you can look at the list and try again.`);
    const alliance=new Set((await allianceGuilds(guildId)).map(g=>g.roleId).filter(r=>r!==guild.roleId));
    for(const {member} of stay){
      const roles:string[]=(member.roles??[]).map(String);
      // Someone who is still in another allied guild keeps the alliance's roles.
      if(!roles.some(r=>alliance.has(r)))for(const r of [ALLIANCE.member,ALLIANCE.leader,ALLIANCE.officer])if(roles.includes(r))await discord(`/guilds/${guildId}/members/${member.user.id}/roles/${r}`,{method:'DELETE',reason}).catch(()=>{});
    }
    await discord(`/guilds/${guildId}/roles/${guild.roleId}`,{method:'DELETE',reason}).catch((e:any)=>{if(e.status!==404)throw e;});
    await db.query(`DELETE FROM guild_prefix_rules WHERE guild_id=$1 AND role_id=$2`,[guildId,guild.roleId]);
    await db.query(`DELETE FROM alliance_guild_profiles WHERE guild_id=$1 AND role_id=$2`,[guildId,guild.roleId]);
    await db.query(`DELETE FROM role_connections WHERE guild_id=$1 AND source_role_id=$2`,[guildId,guild.roleId]);
    await db.query(`UPDATE role_connections SET destination_role_ids=destination_role_ids-$2::text WHERE guild_id=$1 AND destination_role_ids ? $2::text`,[guildId,guild.roleId]);
    await db.query(`UPDATE alliance_requests SET status='CANCELLED',decided_at=NOW() WHERE guild_id=$1 AND role_id=$2 AND status='PENDING'`,[guildId,guild.roleId]);
    for(const {member} of stay)if(!member.user?.bot&&nameOf(member).toLowerCase().includes(guild.prefix.toLowerCase())){
      const other=rules.find(r=>r.roleId!==guild.roleId&&(member.roles??[]).includes(r.roleId)),base=nicknameBase(nameOf(member),rules.map(r=>r.prefix));
      await discord(`/guilds/${guildId}/members/${member.user.id}`,{method:'PATCH',body:JSON.stringify({nick:(other?`${other.prefix} ${base}`:base).slice(0,32)}),reason}).catch(()=>{});
    }
    await markAllied(guildId,tagOf(guild.prefix),false).catch(e=>console.warn('[alliance] the guild catalogue was not updated',e.message));
    await note('DONE');
  }catch(e:any){await note('FAILED',String(e?.message??e).slice(0,300)).catch(()=>{});}
  finally{invalidateAuthzCache();}
}

/** The guilds that this member shares with others as an alliance leader. */
export function ledGuilds(roles:string[],rules:Guild[]){return roles.includes(ALLIANCE.leader)?rules.filter(r=>roles.includes(r.roleId)):[];}
export async function selfServiceGuilds(guildId:string,roles:string[]){
  if(!roles.includes(ALLIANCE.leader)&&!roles.includes(ALLIANCE.officer))return [];
  return (await allianceGuilds(guildId)).filter(g=>roles.includes(g.roleId));
}
export async function selfServiceGuild(guildId:string,uid:string,roleId:string){
  const me=await discord(`/guilds/${guildId}/members/${uid}`);
  const guild=(await selfServiceGuilds(guildId,(me.roles??[]).map(String))).find(g=>g.roleId===roleId);
  return guild?{roleId,tag:tagOf(guild.prefix)}:null;
}
const people=new Map<string,{at:number;list:Promise<any[]>}>();
/** Everyone in the server, at most 20 seconds old. */
export function recentMembers(guildId:string,fresh=false){
  const old=people.get(guildId);if(old&&!fresh&&Date.now()-old.at<20_000)return old.list;
  const list=everyone(guildId);people.set(guildId,{at:Date.now(),list});list.catch(()=>people.delete(guildId));return list;
}

export function registerAllianceRoutes(app:any,{guildId,requireMember,requireAdmin,userId}:{guildId:string;requireMember:any;requireAdmin:any;userId:(req:any)=>string}){
  const answer=(run:(req:any,reply:any)=>Promise<any>)=>async(req:any,reply:any)=>{
    try{return await run(req,reply);}
    catch(e:any){
      if(e instanceof z.ZodError)return reply.code(400).send({error:'invalid_request',message:e.issues[0]?.message??'Check what you entered.'});
      const status=e.statusCode??(e.status===403?403:502);if(!e.statusCode)req.log?.warn?.({error:e.message},'alliance request failed');
      return reply.code(status).send({error:'alliance_error',message:e.status===403?'Discord did not allow this. The bot needs Manage Roles and Kick Members, and its role must be above the guild roles.':e.statusCode||e.status?String(e.message):'Something went wrong. Try again in a moment.'});
    }
  };
  const latest=()=>many<any>(`SELECT id,action,role_id,prefix,actor_id,CASE WHEN status='RUNNING' AND updated_at<NOW()-INTERVAL '3 minutes' THEN 'FAILED' ELSE status END status,total,jsonb_array_length(removed) done,problem,created_at FROM alliance_guild_log WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 12`,[guildId]);
  app.get('/v1/alliance/guilds',answer(async(req,reply)=>{
    if(!await requireAdmin(req,reply))return;
    const [guilds,roles,members,log]=await Promise.all([allianceGuilds(guildId),discord(`/guilds/${guildId}/roles`),recentMembers(guildId,true),latest()]);
    const byId=new Map<string,any>(roles.map((r:any)=>[String(r.id),r]));
    return {log,guilds:guilds.map(g=>{const holders=members.filter(m=>(m.roles??[]).includes(g.roleId)),role=byId.get(g.roleId);
      return {...g,name:role?.name??null,color:role?.color?`#${Number(role.color).toString(16).padStart(6,'0')}`:null,members:holders.length,leaders:holders.filter(m=>m.roles.includes(ALLIANCE.leader)).map(nameOf)};})};
  }));
  app.get('/v1/alliance/log',answer(async(req,reply)=>{if(!await requireAdmin(req,reply))return;return latest();}));
  app.post('/v1/alliance/guilds',answer(async(req,reply)=>{
    if(!await requireAdmin(req,reply))return;
    const b=z.object({tag:z.string().trim().transform(t=>t.replace(/^\[|\]$/g,'').trim()).pipe(z.string().min(1,'Enter the tag of the guild.').max(12,'Use at most 12 characters.').regex(/^[^\[\]\n@`]+$/,'Use the tag alone, for example KKG.'))}).parse(req.body??{});
    const made=await addGuild(guildId,userId(req),b.tag);invalidateAuthzCache();return {ok:true,...made};
  }));
  const role=z.string().regex(/^\d{15,22}$/);
  app.get('/v1/alliance/guilds/:roleId/removal',answer(async(req,reply)=>{
    if(!await requireAdmin(req,reply))return;
    const {guild,leave,stay}=await removalPlan(guildId,role.parse(req.params.roleId)),shape=(m:any)=>({id:String(m.user.id),name:nameOf(m),avatar:avatarOf(m)});
    return {prefix:guild.prefix,leave:leave.map(shape),stay:stay.map(x=>({...shape(x.member),why:x.why}))};
  }));
  app.post('/v1/alliance/guilds/:roleId/removal',answer(async(req,reply)=>{
    if(!await requireAdmin(req,reply))return;
    const roleId=role.parse(req.params.roleId),actor=userId(req),b=z.object({userIds:z.array(role).max(5000)}).parse(req.body??{});
    const allowed=await checkAssignableRoles(guildId,actor,[roleId]);if(!allowed.ok)throw fail(allowed.message,allowed.status);
    const plan=await removalPlan(guildId,roleId),approved=new Set<string>(b.userIds);
    if(plan.leave.some(m=>!approved.has(String(m.user.id))))throw fail('The members of this guild have changed. Look at the list again.');
    const job=randomUUID();
    await db.query(`UPDATE alliance_guild_log SET status='FAILED',problem='The bot restarted before this was finished.' WHERE guild_id=$1 AND role_id=$2 AND status='RUNNING' AND updated_at<NOW()-INTERVAL '3 minutes'`,[guildId,roleId]);
    const started=await db.query(`INSERT INTO alliance_guild_log(id,guild_id,action,role_id,prefix,actor_id,total) VALUES($1,$2,'REMOVED',$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[job,guildId,roleId,plan.guild.prefix,actor,plan.leave.length]);
    if(!started.rowCount)throw fail('This guild is already being removed.');
    void removeGuild(guildId,job,plan,approved);
    return {ok:true,job};
  }));

  const profileOf=async(req:any)=>{
    const guild=await selfServiceGuild(guildId,userId(req),role.parse(req.params.roleId));
    if(!guild)throw fail('Only leaders and officers of this guild can change this.',403);
    return guild;
  };
  const keepLogos=()=>void restoreLogos(guildId).catch(e=>app.log?.warn?.({err:e},'guild logos could not be restored'));
  keepLogos();const logoTimer=setInterval(keepLogos,24*3_600_000);logoTimer.unref();app.addHook?.('onClose',async()=>clearInterval(logoTimer));
  app.put('/v1/alliance/self/:roleId/invite',answer(async(req,reply)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const b=z.object({invite:z.string().max(200)}).parse(req.body??{});return setInvite(guildId,await profileOf(req),userId(req),b.invite);
  }));
  app.put('/v1/alliance/self/:roleId/logo',{bodyLimit:12_000_000},answer(async(req,reply)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const guild=await profileOf(req),data=z.object({data:z.string().max(11_500_000).nullable()}).parse(req.body??{}).data;
    const m=data===null?null:/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);if(data!==null&&!m)throw fail('Use a PNG, JPEG or WebP picture.',400);
    return setLogo(guildId,guild,userId(req),m?Buffer.from(m[1]!,'base64'):null);
  }));
  app.get('/v1/alliance/self',answer(async(req,reply)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const me=await discord(`/guilds/${guildId}/members/${userId(req)}`),roles=(me.roles??[]).map(String);
    const mine=await selfServiceGuilds(guildId,roles),leads=roles.includes(ALLIANCE.leader);
    if(!mine.length)return reply.code(403).send({error:'alliance_leader_required',message:'This page is for alliance leaders and officers who have the role of their guild.'});
    const [members,shown]=await Promise.all([leads?recentMembers(guildId):[],profiles(guildId,mine.map(g=>g.roleId))]),none={invite:'',inviteName:null,logo:null};
    return {me:userId(req),guilds:mine.map(g=>({...g,tag:tagOf(g.prefix),leads,helps:true,...(shown.get(g.roleId)??none),members:members.filter(m=>!m.user?.bot&&(m.roles??[]).includes(g.roleId)).map(m=>({id:String(m.user.id),name:nameOf(m),username:String(m.user.username??''),avatar:avatarOf(m),leader:m.roles.includes(ALLIANCE.leader),officer:m.roles.includes(ALLIANCE.officer)})).sort((a,b)=>a.name.localeCompare(b.name))}))};
  }));
  app.post('/v1/alliance/self',answer(async(req,reply)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const b=z.object({roleId:role,userId:role,role:z.enum(['leader','officer'])}).parse(req.body??{}),actor=userId(req);
    // Read both people from Discord now: roles may have changed since the page was opened.
    const [me,them,rules]=await Promise.all([discord(`/guilds/${guildId}/members/${actor}`),discord(`/guilds/${guildId}/members/${b.userId}`).catch((e:any)=>{if(e.status===404)throw fail('This member has left the server.',404);throw e;}),allianceGuilds(guildId)]);
    const shared=ledGuilds((me.roles??[]).map(String),rules).filter(g=>g.roleId===b.roleId&&(them.roles??[]).includes(g.roleId));
    if(!shared.length||them.user?.bot)throw fail('You can only do this for members of your own guild.',403);
    await discord(`/guilds/${guildId}/members/${b.userId}/roles/${ALLIANCE[b.role]}`,{method:'PUT',body:'',reason:`Alliance ${b.role} of ${shared[0]!.prefix}, given by ${nameOf(me)}`});
    people.delete(guildId);invalidateAuthzCache(b.userId);
    return {ok:true};
  }));
}
