import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {db,oneOrNone} from '@bom/db';

/** How the main bot and the server look. Music bots keep their own branding. */
export const MISFIT_PERSONA={
 name:'Misfit',
 /** Older names: an existing role with one of these names is renamed rather than duplicated. */
 previousNames:['Jolly Misfit','Evil Misfit','Thankful Misfit'],
 assetDir:'branding/standard',
 avatar:'misfit-avatar.png',
 banner:'misfit-banner.png',
 roleIcon:'misfit-role-icon.png',
 roleColor:0xc82333,
 serverIcon:'server-icon.png',
 /** Server banner: the animated GIF from boost level 3, the still picture before that. */
 serverBannerAnimated:'server-banner.gif',
 serverBanner:'server-banner.png',
};

const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function assets(){
 const rel=join('assets',MISFIT_PERSONA.assetDir),candidates=[resolve(process.cwd(),'apps/controller',rel),resolve(process.cwd(),rel),resolve(process.cwd(),'../../apps/controller',rel)];
 return candidates.find(p=>existsSync(join(p,MISFIT_PERSONA.avatar)))??candidates[0];
}

export async function applyMisfitBranding(client:any,guildId:string){
 const P=MISFIT_PERSONA,dir=assets(),reason='Misfit branding';
 const warn=(part:string,e:any)=>console.warn(`[misfit-branding] ${part} deferred:`,e.message??e);
 if(client.user.username!==P.name)await client.user.setUsername(P.name).catch((e:any)=>warn('Username',e));
 const guild=await client.guilds.fetch(guildId),me=await guild.members.fetchMe();
 if(me.nickname!==P.name)await me.setNickname(P.name,reason).catch((e:any)=>warn('Nickname',e));
 // The row must exist before any step records what it uploaded, even if the avatar step fails.
 await db.query("INSERT INTO bot_branding_state(guild_id,avatar_sha) VALUES($1,'') ON CONFLICT(guild_id) DO NOTHING",[guildId]);
 const state=await oneOrNone<any>('SELECT * FROM bot_branding_state WHERE guild_id=$1',[guildId]);
 try{const avatar=await readFile(join(dir,P.avatar)),hash=digest(avatar);if(state?.avatar_sha!==hash||!client.user.avatar){await client.user.setAvatar(avatar);await db.query('UPDATE bot_branding_state SET avatar_sha=$2 WHERE guild_id=$1',[guildId,hash]);}}catch(e){warn('Avatar',e);}
 try{const banner=await readFile(join(dir,P.banner)),hash=digest(banner);if(state?.banner_sha!==hash||!client.user.banner){await client.user.setBanner(banner);await db.query('UPDATE bot_branding_state SET banner_sha=$2 WHERE guild_id=$1',[guildId,hash]);}}catch(e){warn('Banner',e);}
 // Server icon and banner. Both need the bot's Manage Server permission.
 try{
  const icon=await readFile(join(dir,P.serverIcon)),hash=digest(icon);
  if(state?.guild_icon_sha!==hash){await guild.setIcon(icon,'BOM server icon');await db.query('UPDATE bot_branding_state SET guild_icon_sha=$2 WHERE guild_id=$1',[guildId,hash]);console.info('[misfit-branding] Server icon updated.');}
 }catch(e){warn('Server icon',e);}
 try{
  const animated=guild.features.includes('ANIMATED_BANNER')&&existsSync(join(dir,P.serverBannerAnimated));
  if(!animated&&!guild.features.includes('BANNER'))console.info('[misfit-branding] Server banners need boost level 2 (animated: level 3); the banner is ready for when it unlocks.');
  else{const banner=await readFile(join(dir,animated?P.serverBannerAnimated:P.serverBanner)),hash=digest(banner);
   if(state?.guild_banner_sha!==hash){await guild.setBanner(banner,'BOM server banner');await db.query('UPDATE bot_branding_state SET guild_banner_sha=$2 WHERE guild_id=$1',[guildId,hash]);console.info(`[misfit-branding] Server banner set to the ${animated?'animated video':'still'} banner.`);}}
 }catch(e){warn('Server banner',e);}
 try{
  await guild.roles.fetch();
  const names=[P.name,...P.previousNames];
  let role=process.env.MISFIT_ROLE_ID?guild.roles.cache.get(process.env.MISFIT_ROLE_ID):guild.roles.cache.find((r:any)=>!r.managed&&names.includes(r.name));
  if(!role)role=await guild.roles.create({name:P.name,colors:{primaryColor:P.roleColor},permissions:[],reason} as any);
  else if(role.name!==P.name||role.color!==P.roleColor)await role.edit({name:P.name,colors:{primaryColor:P.roleColor},reason} as any);
  if(!me.roles.cache.has(role.id))await me.roles.add(role.id,reason);
  if(guild.features.includes('ROLE_ICONS')){const icon=await readFile(join(dir,P.roleIcon)),hash=digest(icon);if(state?.role_icon_sha!==hash||!role.icon){await role.edit({icon,reason});await db.query('UPDATE bot_branding_state SET role_icon_sha=$2 WHERE guild_id=$1',[guildId,hash]);}}
  else console.info('[misfit-branding] Server role icons are unavailable; the role icon is ready for when they are.');
 }catch(e){warn('Role',e);}
}
