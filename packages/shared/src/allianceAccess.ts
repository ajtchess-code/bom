/** Roles and channel of the alliance on the BOM server. */
export const ALLIANCE={template:'1576383159367372891',member:'1546221852102500505',leader:'1546222585899917433',officer:'1559240961480204420',channel:'1549455887150616586'} as const;
/** Default-deny API and page surface for a dashboard alliance-role account. */
export function allianceDashboardPath(path:string){return ['/dashboard/alliance','/dashboard/rankings','/dashboard/courier','/dashboard/music','/dashboard/port-battles','/dashboard/port-battles/alliance','/dashboard/diplomacy','/dashboard/secret-santa'].includes(path.replace(/\/$/,''));}
export function allianceSelfApiAllowed(path:string,method:string){
 if(path==='/v1/alliance/self')return method==='GET'||method==='POST';
 if(/^\/v1\/alliance\/self\/\d{15,22}\/(?:invite|logo)$/.test(path))return method==='PUT';
 const match=/^\/v1\/alliance\/self\/\d{15,22}\/webhooks(?:\/([a-f0-9-]{36})(\/sync)?)?$/.exec(path);
 if(!match)return false;
 if(!match[1])return method==='GET'||method==='POST';
 return method===(match[2]?'POST':'DELETE');
}
export function allianceApiAllowed(path:string,method:string){
 if(allianceSelfApiAllowed(path,method))return true;
 if(method==='GET'&&(path==='/v1/wosb/rankings'||/^\/v1\/wosb\/rankings\/player\/[^/]+$/.test(path)))return true;
 if(path==='/v1/wosb/courier')return method==='GET'||method==='POST';
 if(path==='/v1/wosb/courier/catalogue')return method==='GET';
 if(/^\/v1\/wosb\/courier\/[a-f0-9-]{36}\/(claim|release|cancel|complete)$/i.test(path))return method==='POST';
 if(path==='/v1/secret-santa/current'&&method==='GET')return true;
 if(/^\/v1\/secret-santa\/[a-f0-9-]{36}\/signup$/i.test(path)&&['POST','DELETE'].includes(method))return true;
 if(/^\/v1\/secret-santa\/[a-f0-9-]{36}\/(gift-sent|gift-received)$/i.test(path)&&method==='POST')return true;
 if(method==='GET'&&['/v1/access','/v1/event-tool','/v1/event-tool/summary','/v1/community/diplomacy','/v1/community/diplomacy/chart','/v1/wosb/map','/v1/wosb/catalogue','/v1/wosb/builds','/v1/wosb/pb-config','/v1/wosb/pb-access','/v1/wosb/port-battles','/v1/wosb/port-battles/events','/v1/wosb/port-battle-templates'].includes(path))return true;
 if(method==='GET'&&/^\/v1\/wosb\/port-battles\/[a-f0-9-]{36}$/i.test(path))return true;
 if(/^\/v1\/wosb\/port-battles\/[a-f0-9-]{36}\/signup$/i.test(path))return ['POST','DELETE'].includes(method);
  if(/^\/v1\/event-tool\/(items|quests)\/[^/]+$/.test(path)||['/v1/event-tool/reminders','/v1/event-tool/earnings'].includes(path))return method==='PUT';
 if(method==='GET'&&['summary','features','source-capabilities','history/search','community','stats','achievements','profile','preferences','recommendations','events'].some(s=>path==='/v1/music/'+s))return true;
 if(method==='GET'&&/^\/v1\/music\/room\/[a-f0-9-]{36}\/live$/i.test(path))return true;
 if(method==='POST'&&['/v1/music/actions','/v1/music/feedback','/v1/music/favorites','/v1/music/queue/reorder'].includes(path))return true;
 if(method==='POST'&&/^\/v1\/music\/rooms\/[a-f0-9-]{36}\/actions$/i.test(path))return true;
 if(method==='PUT'&&['/v1/music/preferences','/v1/music/room-settings','/v1/music/profile'].includes(path))return true;
 return method==='DELETE'&&/^\/v1\/music\/favorites\/[^/]+\/[^/]+$/.test(path);
}
/**
 * Extra Port Battle calls for an allied scheduler. Ownership (a battle they created, for an allied guild) is
 * checked separately; this only lists the actions that can ever be theirs. Invitations, templates, coordination
 * boards and tactical briefs stay with BOM officers.
 */
export function allianceSchedulerApiAllowed(path:string,method:string){
 if(path==='/v1/wosb/port-battles')return method==='POST';
 if(path==='/v1/wosb/alliance-webhooks')return ['GET','POST'].includes(method);
 if(/^\/v1\/wosb\/alliance-webhooks\/[a-f0-9-]{36}$/i.test(path))return method==='DELETE';
 if(/^\/v1\/wosb\/alliance-webhooks\/[a-f0-9-]{36}\/sync$/i.test(path))return method==='POST';
 const battle=/^\/v1\/wosb\/port-battles\/[a-f0-9-]{36}(\/.*)?$/i.exec(path);
 if(!battle)return false;
 const action=battle[1];
 if(!action)return method==='PATCH';
 if(method==='GET')return action==='/cancellation-status';
 if(method==='POST')return ['/cancel','/reschedule','/guests','/manager-signup','/undo-last-assignment','/result'].includes(action);
 return method==='PUT'&&(/^\/assignments\/[a-f0-9-]{36}$/i.test(action)||/^\/attendance\/\d{15,22}$/.test(action));
}
export function dashboardRoleScope(roles:string[],cfg:any,admin=false):'MEMBER'|'ALLIANCE'|'GUEST'{
 if(admin)return 'MEMBER';
 const memberRoles=[cfg?.member_role_id,cfg?.bom2_member_role_id,cfg?.afk_role_id,cfg?.bom2_afk_role_id,...(Array.isArray(cfg?.leave_member_role_ids)?cfg.leave_member_role_ids:[]),...(Array.isArray(cfg?.officer_role_ids)?cfg.officer_role_ids:[])].filter(Boolean);
 if(memberRoles.some(id=>roles.includes(id)))return 'MEMBER';
 // The scheduler role is enough on its own: an allied officer should not also need the general Alliance role.
 if([cfg?.alliance_role_id,cfg?.alliance_scheduler_role_id].some(id=>id&&roles.includes(id)))return 'ALLIANCE';
 return memberRoles.length?'GUEST':'MEMBER';
}
