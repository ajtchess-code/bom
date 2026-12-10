// When BOM defends a 20v20, 10 of the 20 places in the confirmed fleet are kept for BOM captains.
const tag=(v:any)=>String(v??'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');

/** Places kept for BOM in this battle (0 when the rule doesn't apply). */
export function bomReservedPlaces(battle:{team_size?:any,defender?:any}){return Number(battle.team_size)===20&&tag(battle.defender)==='BOM'?10:0;}

/** Whether a signup flies for BOM. Older signups have no tag: Discord members count as BOM, name-only guests don't. */
/** The [TAG] in a captain's name decides when there is one ("[DED] SaltyBall" is DED); otherwise the signup's guild. */
export function isBomSignup(s:{guild_tag?:any,user_id?:any,display_name?:any}){const named=String(s.display_name??'').match(/^\s*[\[(【]\s*([A-Za-z0-9]{2,6})\s*[\])】]/)?.[1];if(named)return tag(named)==='BOM';return s.guild_tag?tag(s.guild_tag)==='BOM':Boolean(s.user_id);}

export const BOM_RESERVE_MESSAGE='BOM is defending this 20v20, so 10 of the 20 places are kept for BOM captains. Remove another non-BOM captain first.';

/**
 * Null when this signup may join the fleet; otherwise the reason it can't. `others` are the battle's other
 * signups already in the fleet (confirmed or awaiting a ship).
 */
export function bomReserveBlock(battle:any,signup:any,others:any[]){
 const reserved=bomReservedPlaces(battle);if(!reserved||isBomSignup(signup))return null;
 const nonBom=others.filter(s=>!isBomSignup(s)).length;
 return nonBom>=Number(battle.team_size)-reserved?BOM_RESERVE_MESSAGE:null;
}
