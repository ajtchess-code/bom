// Port Timers: every port battle port with its owner, daily battle hour, protection and liberations.
// Members can read it; BOM officers (dashboard admins and BOM port battle managers) keep it up to date.
import {randomUUID} from 'node:crypto';
import {db,many,oneOrNone} from '@bom/db';
import {stablePortKey} from '@bom/shared';

export const PB_PORTS=[
  {name:'Aruba',rate:2,size:20},{name:'Bord Radel',rate:1,size:20},{name:'Bridgetown',rate:1,size:20},{name:'Charleston',rate:1,size:15},
  {name:'Cursed City',rate:3,size:15},{name:'Devios',rate:1,size:15},{name:'Everston',rate:2,size:40},{name:'Fiji',rate:6,size:15},
  {name:'Gelbion',rate:3,size:20},{name:'Gray Island',rate:1,size:10},{name:'La Navidad',rate:1,size:40},{name:'Laguna Blanco',rate:1,size:20},
  {name:'Los Catuano',rate:6,size:15},{name:'Masadora',rate:1,size:10},{name:'Nevis',rate:1,size:20},{name:'Nisogora',rate:3,size:10},
  {name:'North Bastion',rate:4,size:15},{name:'Northside',rate:5,size:20},{name:'Oneg',rate:2,size:10},{name:'San Cristobel',rate:4,size:20},
  {name:'San Martinas',rate:1,size:15},{name:'Severoangelsk',rate:4,size:20},{name:'South Bastion',rate:5,size:20},{name:'Thermopylae',rate:1,size:20},
  {name:'West Bastion',rate:1,size:20}
] as const;

export const LIBERATION_DAYS=10;
const slug=(v:string)=>v.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const tag=(v:any)=>String(v??'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,12);

export async function listPortTimers(guildId:string){
    const [rows,libs]=await Promise.all([
      many<any>('SELECT * FROM pb_port_timers WHERE guild_id=$1',[guildId]),
      many<any>('SELECT * FROM pb_port_liberations WHERE guild_id=$1 AND expires_at>now() ORDER BY expires_at',[guildId]),
    ]);
    const state=new Map(rows.map(r=>[r.port_key,r]));
    return PB_PORTS.map(p=>{const key=slug(p.name),s:any=state.get(key)??{};return {key,name:p.name,rate:p.rate,size:p.size,ownerTag:s.owner_tag??null,windowHour:s.window_hour??null,protectionUntil:s.protection_until??null,protectionUsed:Boolean(s.protection_used),notes:s.notes??'',updatedAt:s.updated_at??null,liberations:libs.filter(l=>l.port_key===key).map(l=>({id:l.id,tag:l.liberated_tag,liberatedAt:l.liberated_at,expiresAt:l.expires_at}))};});
  }

type Timer = Awaited<ReturnType<typeof listPortTimers>>[number];

/** Geography supplies coordinates. Timers supply all mutable data for the Discord map. */
export function timerMapPorts(markers:{name:string;lat:number;lng:number}[],timers:Timer[],offset:number,alliedTags:string[]) {
 const allies=new Set(alliedTags.map(tag=>tag.toUpperCase()));
 const positions=new Map(markers.map(marker=>[stablePortKey(marker.name),marker]));
 return timers.flatMap(timer=>{
  const position=positions.get(stablePortKey(timer.name));
  if(!position)return [];
  return [{
   name:timer.name,lat:position.lat,lng:position.lng,
   ...(timer.updatedAt?{owner_tag:timer.ownerTag}:{}),
   window_start:timer.windowHour===null?null:`${String(timer.windowHour).padStart(2,'0')}:00`,
   timer_hour:timer.windowHour,
   timer_defense:allies.has(String(timer.ownerTag??'').toUpperCase()),
   game_offset_minutes:offset,
   protected_until:timer.protectionUntil,
   liberations:timer.liberations,
  }];
 });
}

export function registerPortTimers(app:any,{guildId,requireMember,pbManager,userId}:{guildId:string;requireMember:any;pbManager:any;userId:(req:any)=>string}){
  const byKey=new Map(PB_PORTS.map(p=>[slug(p.name),p]));
  async function officer(req:any,reply:any){if(!await pbManager(req,reply))return false;const a=req._pbMemberAccess;if(a?.pbOnly||a?.allianceOnly){reply.code(403).send({error:'bom_officers_only',message:'Only BOM officers can change port timers.'});return false;}return true;}
  app.get('/v1/wosb/port-timers',async(req:any,reply:any)=>{if(!(await requireMember(req,reply))?.member)return;return {ports:await listPortTimers(guildId),liberationDays:LIBERATION_DAYS,now:new Date().toISOString()};});
  app.put('/v1/wosb/port-timers/:port',async(req:any,reply:any)=>{
    if(!await officer(req,reply))return;const key=String(req.params.port);if(!byKey.has(key))return reply.code(404).send({error:'unknown_port'});
    const b=req.body??{},old=await oneOrNone<any>('SELECT * FROM pb_port_timers WHERE guild_id=$1 AND port_key=$2',[guildId,key]);
    const owner=b.ownerTag===undefined?old?.owner_tag??null:(tag(b.ownerTag)||null);
    let hour=b.windowHour===undefined?old?.window_hour??null:b.windowHour===null||b.windowHour===''?null:Number(b.windowHour);
    if(hour!==null&&!(Number.isInteger(hour)&&hour>=0&&hour<=23))return reply.code(400).send({error:'invalid_hour',message:'Battle hour must be 0–23.'});
    // Protection: set by time left (days/hours/minutes) or cleared. Starting protection marks it used for this owner.
    let until=old?.protection_until??null,used=b.protectionUsed===undefined?Boolean(old?.protection_used):Boolean(b.protectionUsed);
    if(b.protection===null)until=null;
    else if(b.protection&&typeof b.protection==='object'){const mins=Math.round((Number(b.protection.days)||0)*1440+(Number(b.protection.hours)||0)*60+(Number(b.protection.minutes)||0));if(!(mins>0&&mins<=60*24*30))return reply.code(400).send({error:'invalid_protection',message:'Protection must be between 1 minute and 30 days.'});until=new Date(Date.now()+mins*60000);used=true;}
    // A new owner gets a fresh protection: clear the old owner's timer and "used" mark.
    if(old&&owner!==old.owner_tag&&b.protectionUsed===undefined&&!b.protection){until=null;used=false;}
    const notes=b.notes===undefined?old?.notes??'':String(b.notes).slice(0,500);
    await db.query(`INSERT INTO pb_port_timers(guild_id,port_key,owner_tag,window_hour,protection_until,protection_used,notes,updated_by,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT(guild_id,port_key) DO UPDATE SET owner_tag=EXCLUDED.owner_tag,window_hour=EXCLUDED.window_hour,protection_until=EXCLUDED.protection_until,protection_used=EXCLUDED.protection_used,notes=EXCLUDED.notes,updated_by=EXCLUDED.updated_by,updated_at=now()`,[guildId,key,owner,hour,until,used,notes,userId(req)]);
    return {ok:true,port:(await listPortTimers(guildId)).find(p=>p.key===key)};
  });
  app.post('/v1/wosb/port-timers/:port/liberations',async(req:any,reply:any)=>{
    if(!await officer(req,reply))return;const key=String(req.params.port);if(!byKey.has(key))return reply.code(404).send({error:'unknown_port'});
    const t=tag(req.body?.tag);if(!t)return reply.code(400).send({error:'guild_required',message:'Choose the guild that was liberated.'});
    // Marking the same guild again restarts its 10 days rather than adding a second line.
    await db.query('DELETE FROM pb_port_liberations WHERE guild_id=$1 AND port_key=$2 AND liberated_tag=$3',[guildId,key,t]);
    await db.query(`INSERT INTO pb_port_liberations(id,guild_id,port_key,liberated_tag,liberated_at,expires_at,created_by) VALUES($1,$2,$3,$4,now(),now()+make_interval(days=>$5),$6)`,[randomUUID(),guildId,key,t,LIBERATION_DAYS,userId(req)]);
    return {ok:true,port:(await listPortTimers(guildId)).find(p=>p.key===key)};
  });
  app.delete('/v1/wosb/port-timers/:port/liberations/:id',async(req:any,reply:any)=>{
    if(!await officer(req,reply))return;if(!/^[0-9a-f-]{36}$/i.test(String(req.params.id)))return reply.code(400).send({error:'invalid_id'});await db.query('DELETE FROM pb_port_liberations WHERE guild_id=$1 AND port_key=$2 AND id=$3',[guildId,String(req.params.port),String(req.params.id)]);return {ok:true};
  });
}
