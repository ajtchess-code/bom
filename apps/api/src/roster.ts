/** The member lists: BOM's own, and the alliance's guild by guild. */
import {db,many,oneOrNone} from '@bom/db';
import {ALLIANCE} from '@bom/shared';
import {allianceGuilds,recentMembers} from './alliance.js';
import {discordContext} from './authz.js';

type Role={id:string;name:string;color?:number;position?:number};
export type RosterGroup={key:string;name:string;members:RosterMember[]};
export type RosterMember={id:string;name:string;username:string;avatar:string|null;joinedAt:string|null;role:string|null;color:string|null;marks:string[]};
const list=(v:unknown):string[]=>{try{const x=typeof v==='string'?JSON.parse(v):v;return Array.isArray(x)?x.map(String):[];}catch{return [];}};
const hex=(n:any)=>Number(n)?`#${Number(n).toString(16).padStart(6,'0')}`:null;

/**
 * Sorts members into groups. A member is listed once per group they hold a role of, leaders and officers first, then by highest Discord role.
 * `plain` are roles that say nothing inside a group, such as the guild's own role, so the next one is shown instead.
 */
export function rosterGroups(members:any[],roles:Role[],groups:{key:string;name:string;roles:string[]}[],marks:[string,string[]][],away:Set<string>,plain:string[]=[]):RosterGroup[]{
  const byId=new Map(roles.map(r=>[String(r.id),r])),skip=new Set(plain);
  const place=(m:any)=>Math.max(0,...(m.roles??[]).map((id:string)=>Number(byId.get(String(id))?.position??0)));
  return groups.map(g=>({key:g.key,name:g.name,members:members.filter(m=>!m.user?.bot&&(!g.roles.length||g.roles.some(r=>(m.roles??[]).includes(r)))).map(m=>{
    const own:string[]=(m.roles??[]).map(String),top=own.filter(id=>!skip.has(id)&&!g.roles.includes(id)).map(id=>byId.get(id)).filter(Boolean).sort((a,b)=>Number(b!.position??0)-Number(a!.position??0))[0];
    const rank=marks.findIndex(([,ids])=>ids.some(id=>own.includes(id)));
    return {rank:rank<0?marks.length:rank,at:place(m),row:{id:String(m.user.id),name:String(m.nick??m.user.global_name??m.user.username),username:String(m.user.username??''),
      avatar:m.user.avatar?`https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64`:null,joinedAt:m.joined_at??null,role:top?.name??null,color:hex(top?.color),
      marks:[...marks.filter(([,ids])=>ids.some(id=>own.includes(id))).map(([name])=>name),...(away.has(String(m.user.id))?['Away']:[])]}};
  }).sort((a,b)=>a.rank-b.rank||b.at-a.at||a.row.name.localeCompare(b.row.name)).map(x=>x.row)}));
}

let stored=0;
/** Search and other pages look names up in the database. Bring them up to date at most once an hour. */
async function storeNames(guildId:string,members:any[]){
  if(Date.now()-stored<3_600_000)return;stored=Date.now();
  const rows=members.filter(m=>!m.user?.bot).map(m=>({id:String(m.user.id),name:m.nick??m.user.global_name??m.user.username,username:m.user.username??null,avatar:m.user.avatar?`https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=256`:null,joined:m.joined_at??null}));
  await db.query(`INSERT INTO member_profiles(guild_id,user_id,display_name,username,avatar_url,joined_at) SELECT $1,id,name,username,avatar,joined FROM jsonb_to_recordset($2::jsonb) AS r(id text,name text,username text,avatar text,joined timestamptz)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET display_name=EXCLUDED.display_name,username=EXCLUDED.username,avatar_url=EXCLUDED.avatar_url,joined_at=COALESCE(member_profiles.joined_at,EXCLUDED.joined_at)`,[guildId,JSON.stringify(rows)]).catch(e=>{stored=0;console.warn('[roster] names could not be stored',e?.message);});
}

export function registerRosterRoutes(app:any,{guildId,requireMember}:{guildId:string;requireMember:any}){
  app.get('/v1/membership/roster',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const s=await oneOrNone<any>(`SELECT roster_enabled,member_role_id,afk_role_id,bom2_member_role_id,bom2_afk_role_id,officer_role_ids FROM membership_settings WHERE guild_id=$1`,[guildId]);
    if(!s?.roster_enabled)return reply.code(404).send({error:'roster_disabled',message:'The roster is switched off.'});
    const [members,ctx,away]=await Promise.all([recentMembers(guildId),discordContext(),many<any>(`SELECT user_id FROM member_leaves WHERE guild_id=$1 AND status='AWAY'`,[guildId])]);
    void storeNames(guildId,members);
    const id=(v:any)=>v?[String(v)]:[],first=[...id(s.member_role_id),...id(s.afk_role_id)],second=[...id(s.bom2_member_role_id),...id(s.bom2_afk_role_id)];
    // Without a member role in the settings nobody can be told apart, so the list is everyone.
    const groups=[{key:'bom',name:'Band of Misfits',roles:first},...(second.length?[{key:'bom2',name:'BoM 2',roles:second}]:[])];
    return {groups:rosterGroups(members,ctx.roles??[],groups,[['Officer',list(s.officer_role_ids)]],new Set(away.map(a=>String(a.user_id))),[...first,...second])};
  });
  app.get('/v1/alliance/roster',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const [members,ctx,guilds]=await Promise.all([recentMembers(guildId),discordContext(),allianceGuilds(guildId)]),roles:Role[]=ctx.roles??[];
    return {groups:rosterGroups(members,roles,guilds.map(g=>({key:g.roleId,name:g.prefix,roles:[g.roleId]})),[['Leader',[ALLIANCE.leader]],['Officer',[ALLIANCE.officer]]],new Set(),[ALLIANCE.member,ALLIANCE.leader,ALLIANCE.officer,...guilds.map(g=>g.roleId)])};
  });
}
