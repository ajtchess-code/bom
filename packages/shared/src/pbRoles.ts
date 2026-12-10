// Port battle roles. Players sign up for roles, not ships: each picks up to three of these per battle, and officers
// place each captain in the fleet under one of them. The chosen roles are stored in pb_signups.ships and the assigned
// role in pb_signups.confirmed_ship (the column names predate roles), so the roster, DMs and AAR keep working.
export const PB_ROLES=['Heavy','Combat','Siege','Flanker','Barrels','Huracan'] as const;
export type PBRole=typeof PB_ROLES[number];
export const PB_MAX_ROLES=3;
export function isPbRole(value:unknown):value is PBRole{return typeof value==='string'&&(PB_ROLES as readonly string[]).includes(value);}
/** Keeps known roles only, once each, in the order given, at most three. */
export function cleanPbRoles(value:unknown):PBRole[]{const list=Array.isArray(value)?value:[];return [...new Set(list.map(String).filter(isPbRole))].slice(0,PB_MAX_ROLES) as PBRole[];}
/** Canonical order for grouping the fleet; anything else (a ship name left from before roles) sorts after. */
export function pbRoleOrder(value:unknown){const i=(PB_ROLES as readonly string[]).indexOf(String(value??''));return i<0?PB_ROLES.length:i;}
