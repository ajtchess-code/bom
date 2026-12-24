// Admin: add or remove Discord roles for a member from the dashboard.
import {db} from '@bom/db';
import {discordRequest} from '@bom/redis';
import {invalidateAuthzCache,isDashboardOwner} from './authz.js';

const apiBase='https://discord.com/api/v10';
const ADMINISTRATOR=1n<<3n,MANAGE_ROLES=1n<<28n,MANAGE_GUILD=1n<<5n;
const idOk=(s:string)=>/^\d{5,25}$/.test(s);

export async function discord(path:string,init:RequestInit&{reason?:string}={}){
  const headers=new Headers({Authorization:`Bot ${process.env.DISCORD_BOT_TOKEN??''}`});
  if(init.body)headers.set('content-type','application/json');
  if(init.reason)headers.set('X-Audit-Log-Reason',encodeURIComponent(init.reason).slice(0,500));
  const r=await discordRequest(`${apiBase}${path}`,{...init,headers});
  const text=await r.text();let body:any=null;try{body=text?JSON.parse(text):null;}catch{body=text;}
  if(!r.ok){const e:any=new Error(body?.message??`Discord request failed (${r.status})`);e.status=r.status;throw e;}
  return body;
}

let botId:string|null=null;
export type RoleAuthorityEntry={id:string;name:string;color:string|null;position:number;assignable:boolean;why:string|null;powerful:boolean};
export type RoleAuthorityContext={roles:RoleAuthorityEntry[];rolesById:Map<string,RoleAuthorityEntry>;actorIsOwner:boolean;actorCanManageRoles:boolean;actorTop:number;targetIsOwner:boolean;targetTop:number};

export function evaluateRoleAuthority(params:{guildId:string;guildOwnerId?:string|null;roles:any[];botRoleIds:string[];actorId?:string;actorRoleIds?:string[]|null;targetId?:string;targetRoleIds?:string[]|null;actorIsDashboardOwner?:boolean}):RoleAuthorityContext{
  const {guildId,guildOwnerId,roles,botRoleIds,actorId,actorRoleIds,targetId,targetRoleIds,actorIsDashboardOwner}=params;
  const pos=new Map<string,number>(roles.map((r:any)=>[String(r.id),Number(r.position)]));
  const botTop=Math.max(0,...botRoleIds.map((id:string)=>pos.get(String(id))??0));
  const actorIsOwner=Boolean(actorId&&(String(guildOwnerId??'')===actorId||actorIsDashboardOwner));
  const actorRoleSet=new Set<string>([guildId,...(actorRoleIds??[]).map(String)]);
  let actorPerms=0n;
  for(const r of roles)if(actorRoleSet.has(String(r.id)))actorPerms|=BigInt(r.permissions??'0');
  const actorCanManageRoles=actorIsOwner||Boolean(actorPerms&(ADMINISTRATOR|MANAGE_ROLES));
  const actorTop=actorIsOwner?Number.MAX_SAFE_INTEGER:Math.max(0,...(actorRoleIds??[]).map((id:string)=>pos.get(String(id))??0));
  const targetIsOwner=Boolean(targetId&&String(guildOwnerId??'')===targetId);
  const targetTop=Math.max(0,...(targetRoleIds??[]).map((id:string)=>pos.get(String(id))??0));
  const list=roles.filter((r:any)=>String(r.id)!==guildId).sort((a:any,b:any)=>b.position-a.position).map((r:any)=>{
    const perms=BigInt(r.permissions??'0'),powerful=Boolean(perms&(ADMINISTRATOR|MANAGE_ROLES|MANAGE_GUILD));
    const why=r.managed
      ?'Managed by an integration or bot'
      :r.position>=botTop
        ?"Above the bot's highest role"
        :actorId&&!actorCanManageRoles
          ?'Requires Discord Manage Roles or Administrator permission'
          :actorId&&!actorIsOwner&&r.position>=actorTop
            ?'At or above your highest Discord role'
            :null;
    return {id:String(r.id),name:r.name,color:r.color?`#${Number(r.color).toString(16).padStart(6,'0')}`:null,position:r.position,assignable:!why,why,powerful};
  });
  return {roles:list,rolesById:new Map(list.map(r=>[r.id,r])),actorIsOwner,actorCanManageRoles,actorTop,targetIsOwner,targetTop};
}

export function validateRoleAuthority(ctx:RoleAuthorityContext,roleIds:string[],opts:{actorId?:string;targetId?:string;allowOwnerHigherRoles?:boolean}={}){
  const {actorId,targetId,allowOwnerHigherRoles}=opts;
  if(targetId&&targetId!==actorId&&!ctx.actorIsOwner&&(ctx.targetIsOwner||ctx.targetTop>=ctx.actorTop)){
    return {ok:false as const,status:403,error:'target_outranks_actor',message:'You cannot modify roles of a member whose highest role is at or above yours.'};
  }
  for(const rawId of roleIds){
    const rid=String(rawId);
    const role=ctx.rolesById.get(rid);
    if(!role)return {ok:false as const,status:404,error:'role_not_found',message:`Role ${rid} no longer exists or cannot be assigned.`};
    if(!(allowOwnerHigherRoles&&ctx.actorIsOwner)){
      if(!role.assignable)return {ok:false as const,status:403,error:'role_not_assignable',message:`Cannot use “${role.name}”: ${role.why}.`};
      if(!ctx.actorIsOwner&&role.powerful)return {ok:false as const,status:403,error:'privileged_role_forbidden',message:`You cannot configure or assign privileged role “${role.name}”.`};
    }
  }
  return {ok:true as const};
}

async function roleContext(guildId:string,actorId?:string,targetId?:string){
  botId??=String((await discord('/users/@me')).id);
  const [guild,roles,me,actorMember,targetMember]=await Promise.all([
    discord(`/guilds/${guildId}`),
    discord(`/guilds/${guildId}/roles`),
    discord(`/guilds/${guildId}/members/${botId}`),
    actorId&&idOk(actorId)?discord(`/guilds/${guildId}/members/${actorId}`).catch(()=>null):Promise.resolve(null),
    targetId&&idOk(targetId)?discord(`/guilds/${guildId}/members/${targetId}`):Promise.resolve(null)
  ]);
  return evaluateRoleAuthority({
    guildId,
    guildOwnerId:guild?.owner_id,
    roles,
    botRoleIds:(me.roles??[]).map(String),
    actorId,
    actorRoleIds:actorMember?.roles?.map(String)??null,
    targetId,
    targetRoleIds:targetMember?.roles?.map(String)??null,
    actorIsDashboardOwner:actorId?isDashboardOwner(actorId):false
  });
}

export async function getRoleAuthorityContext(guildId:string,actorId?:string,targetId?:string){
  return roleContext(guildId,actorId,targetId);
}

export async function checkAssignableRoles(guildId:string,actorId:string|undefined,roleIds:string[],opts:{targetId?:string;allowOwnerHigherRoles?:boolean}={}){
  const ctx=await roleContext(guildId,actorId,opts.targetId);
  return validateRoleAuthority(ctx,roleIds,{actorId,targetId:opts.targetId,allowOwnerHigherRoles:opts.allowOwnerHigherRoles});
}

const shape=(m:any)=>({id:String(m.user?.id),name:m.nick??m.user?.global_name??m.user?.username,username:m.user?.username,avatar:m.user?.avatar?`https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64`:null,bot:Boolean(m.user?.bot),roles:(m.roles??[]).map(String)});

export function registerRoleAssignRoutes(app:any,{guildId,requireAdmin,userId}:{guildId:string;requireAdmin:any;userId:(req:any)=>string}){
  const fail=(reply:any,e:any)=>reply.code(e?.status===403?403:e?.status===404?404:502).send({error:'discord_error',message:e?.status===403?"The bot isn't allowed to do that. It needs Manage Roles, and the role must be below the bot's highest role.":String(e?.message??e)});
  app.get('/v1/admin/roles',async(req:any,reply:any)=>{if(!await requireAdmin(req,reply))return;try{const ctx=await roleContext(guildId,userId(req));return {roles:ctx.roles};}catch(e){return fail(reply,e);}});
  app.get('/v1/admin/roles/members',async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    const q=String(req.query?.q??'').trim().slice(0,60);
    try{
      if(idOk(q))return {members:[shape(await discord(`/guilds/${guildId}/members/${q}`))]};
      if(q.length<2)return {members:[]};
      const rows=await discord(`/guilds/${guildId}/members/search?query=${encodeURIComponent(q)}&limit=25`);
      return {members:rows.map(shape)};
    }catch(e:any){if(e?.status===404)return {members:[]};return fail(reply,e);}
  });
  const change=(method:'PUT'|'DELETE')=>async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    const uid=String(req.params.userId),rid=String(req.params.roleId);
    if(!idOk(uid)||!idOk(rid))return reply.code(400).send({error:'invalid_id'});
    try{
      const actor=userId(req);
      const ctx=await roleContext(guildId,actor,uid),role=ctx.roles.find((r:any)=>r.id===rid);
      if(!role)return reply.code(404).send({error:'role_not_found',message:'That role no longer exists.'});
      if(uid!==actor&&!ctx.actorIsOwner&&(ctx.targetIsOwner||ctx.targetTop>=ctx.actorTop))return reply.code(403).send({error:'target_outranks_actor',message:'You cannot modify roles of a member whose highest role is at or above yours.'});
      if(!role.assignable)return reply.code(403).send({error:'role_not_assignable',message:`Cannot change “${role.name}”: ${role.why}.`});
      if(method==='PUT'&&uid===actor&&!ctx.actorIsOwner&&role.powerful)return reply.code(403).send({error:'self_escalation_forbidden',message:'You cannot assign a privileged role to yourself.'});
      await discord(`/guilds/${guildId}/members/${uid}/roles/${rid}`,{method,body:method==='PUT'?'':undefined,reason:`${method==='PUT'?'Added':'Removed'} from the dashboard by ${actor}`});
      invalidateAuthzCache(uid);
      await db.query(`INSERT INTO audit_log(guild_id,actor_id,action,details) VALUES($1,$2,$3,$4)`,[guildId,actor,method==='PUT'?'roles.add':'roles.remove',{userId:uid,roleId:rid,roleName:role.name}]).catch(()=>{});
      return {member:shape(await discord(`/guilds/${guildId}/members/${uid}`))};
    }catch(e){return fail(reply,e);}
  };
  app.put('/v1/admin/roles/members/:userId/roles/:roleId',change('PUT'));
  app.delete('/v1/admin/roles/members/:userId/roles/:roleId',change('DELETE'));
}
