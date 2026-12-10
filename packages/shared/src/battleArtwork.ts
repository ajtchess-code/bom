// Where a port battle's banner lives. The controller draws banners; the API links to them from allied servers'
// schedule messages. Both name the file the same way, so this is shared. Server-only (uses node:crypto).
import {createHash} from 'node:crypto';
import {mergeGuildCatalogue,resolveCatalogueGuild} from './guildCatalogue.js';

/** Bump when the banner design changes, so every banner is redrawn. */
export const BATTLE_ARTWORK_VERSION='cinematic-factions-v11-centred-names';

/** The attacker and defender as the banner sees them. `saved` is the Guild Catalogue as stored. */
export function battleArtworkRecords(b:{attacker?:string,defender?:string},saved:any[],defaults?:any[]){
 const guilds=defaults?mergeGuildCatalogue(defaults,Array.isArray(saved)?saved:[]):saved;
 return [b.attacker,b.defender].map(tag=>({...resolveCatalogueGuild(guilds,String(tag??'')),tag:tag||'?'}));
}
export const battleArtworkKey=(b:{port_name?:string},records:any[])=>createHash('sha256').update(JSON.stringify([BATTLE_ARTWORK_VERSION,b.port_name,records])).digest('hex');
