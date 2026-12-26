/**
 * What an alliance guild shows about itself: its Discord invite in the links panel, and its logo on battle
 * panels, as an emoji and as the icon of its role. Leaders and officers of that guild set both.
 */
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,utimes,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {db,many,oneOrNone} from '@bom/db';
import sharp from 'sharp';
import {discord} from './roleAssign.js';

const fail=(message:string,status=400)=>Object.assign(new Error(message),{statusCode:status});
const artDir=()=>join(process.cwd(),'data','pb-art');
const dashboard=()=>(process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');
export const inviteCode=(text:string)=>/^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([\w-]{2,64})\/?(?:\?.*)?$/i.exec(text.trim())?.[1]??null;

export async function setInvite(guildId:string,guild:{roleId:string;tag:string},actor:string,link:string){
  let code:string|null=null,name:string|null=null;
  if(link.trim()){
    code=inviteCode(link);if(!code)throw fail('Enter a Discord invite, for example https://discord.gg/abc123.');
    const invite=await discord(`/invites/${encodeURIComponent(code)}?with_expiration=true`).catch((e:any)=>{if(e.status===404)throw fail('Discord does not know this invite. It may have expired.');throw e;});
    if(invite.expires_at)throw fail('This invite expires. In your server, create one that is set to never expire, and use that.');
    if(!invite.guild)throw fail('This link does not lead to a server.');
    name=String(invite.guild.name).slice(0,100);
  }
  await db.query(`INSERT INTO alliance_guild_profiles(guild_id,role_id,tag,invite_code,invite_name,updated_by) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(guild_id,role_id) DO UPDATE SET tag=EXCLUDED.tag,invite_code=EXCLUDED.invite_code,invite_name=EXCLUDED.invite_name,updated_by=EXCLUDED.updated_by,updated_at=now()`,[guildId,guild.roleId,guild.tag,code,name,actor]);
  return {invite:code?`https://discord.gg/${code}`:'',inviteName:name};
}

const emojiPrefix=(tag:string)=>`guild_${tag.toLowerCase().replace(/[^a-z0-9]/g,'')||'x'}_`;
/** The bot's own emoji, so that it takes no place in the server's list. */
async function guildEmoji(tag:string,picture:Buffer|null,sha:string){
  const app=String((await discord('/users/@me')).id),prefix=emojiPrefix(tag),name=(prefix+sha.slice(0,8)).slice(0,32);
  const mine=((await discord(`/applications/${app}/emojis`)).items??[]).filter((e:any)=>String(e.name).startsWith(prefix));
  let emoji=mine.find((e:any)=>e.name===name);
  if(picture)emoji??=await discord(`/applications/${app}/emojis`,{method:'POST',body:JSON.stringify({name,image:`data:image/png;base64,${picture.toString('base64')}`})});
  for(const e of mine)if(!picture||e.id!==emoji?.id)await discord(`/applications/${app}/emojis/${e.id}`,{method:'DELETE'}).catch(()=>{});
  return picture&&emoji?`<:${emoji.name}:${emoji.id}>`:'';
}
/** Sets or clears the logo. The battle panels must work; the emoji and role icon are reported when Discord refuses them. */
export async function setLogo(guildId:string,guild:{roleId:string;tag:string},actor:string,upload:Buffer|null){
  let logo:Buffer|null=null,file:string|null=null,sha='';const problems:string[]=[];
  if(upload){
    try{logo=await sharp(upload,{limitInputPixels:40_000_000}).rotate().trim({threshold:4}).resize(512,512,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();}
    catch{throw fail('This picture could not be read. Use a PNG, JPEG or WebP file.');}
    sha=createHash('sha256').update(logo).digest('hex');file=`${sha}.png`;
    await mkdir(artDir(),{recursive:true});await writeFile(join(artDir(),file),logo);
  }
  const small=(edge:number)=>logo?sharp(logo).resize(edge,edge).png({palette:true}).toBuffer():Promise.resolve(null);
  let emoji='';
  try{emoji=await guildEmoji(guild.tag,await small(128),sha);}catch(e:any){problems.push(`The emoji could not be updated: ${e.message}`);}
  try{const icon=await small(64);await discord(`/guilds/${guildId}/roles/${guild.roleId}`,{method:'PATCH',body:JSON.stringify({icon:icon?`data:image/png;base64,${icon.toString('base64')}`:null}),reason:`Logo of ${guild.tag}`});}
  catch(e:any){problems.push(e.status===403?"The role icon could not be set: the bot's role must be above this role, with Manage Roles.":`The role icon could not be set: ${e.message}`);}
  await db.query(`INSERT INTO alliance_guild_profiles(guild_id,role_id,tag,logo,logo_file,updated_by) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(guild_id,role_id) DO UPDATE SET tag=EXCLUDED.tag,logo=EXCLUDED.logo,logo_file=EXCLUDED.logo_file,updated_by=EXCLUDED.updated_by,updated_at=now()`,[guildId,guild.roleId,guild.tag,logo?`\\x${logo.toString('hex')}`:null,file,actor]);
  // The battle panels take the logo and emoji from the guild catalogue.
  await db.query(`UPDATE pb_discord_settings SET guild_catalog=(SELECT COALESCE(jsonb_agg(CASE WHEN upper(g->>'tag')=upper($2::text) THEN g||jsonb_build_object('logoUrl',$3::text,'emoji',$4::text) ELSE g END ORDER BY n),'[]'::jsonb) FROM jsonb_array_elements(guild_catalog) WITH ORDINALITY x(g,n)),updated_at=now()
    WHERE guild_id=$1 AND jsonb_typeof(guild_catalog)='array'`,[guildId,guild.tag,file?`${dashboard()}/pb-art/${file}`:'',emoji]);
  return {logo:file?`/pb-art/${file}`:null,problems};
}
export async function profiles(guildId:string,roleIds:string[]){
  const rows=await many<any>('SELECT role_id,invite_code,invite_name,logo_file FROM alliance_guild_profiles WHERE guild_id=$1 AND $2::jsonb ? role_id',[guildId,roleIds]);
  return new Map(rows.map(r=>[String(r.role_id),{invite:r.invite_code?`https://discord.gg/${r.invite_code}`:'',inviteName:r.invite_name as string|null,logo:r.logo_file?`/pb-art/${r.logo_file}`:null}]));
}
/**
 * Pictures live on disk for the website. Write them again if the folder was emptied, for example by a new installation.
 * The bot deletes battle pictures there that were not used for weeks, so mark the logos as used.
 */
export async function restoreLogos(guildId:string){
  for(const r of await many<any>('SELECT role_id,logo_file FROM alliance_guild_profiles WHERE guild_id=$1 AND logo_file IS NOT NULL',[guildId])){
    const path=join(artDir(),r.logo_file),now=new Date();if(existsSync(path)){await utimes(path,now,now);continue;}
    const row=await oneOrNone<any>('SELECT logo FROM alliance_guild_profiles WHERE guild_id=$1 AND role_id=$2',[guildId,r.role_id]);
    if(row?.logo){await mkdir(artDir(),{recursive:true});await writeFile(path,row.logo);}
  }
}
