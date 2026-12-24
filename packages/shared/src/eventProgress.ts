import {EVENT_ITEMS,type EventItem} from './eventTool.js';
export type EventTag='REQUIRED'|'PRIORITIZE'|'PREFERRED'|'OPTIONAL';
export function eventTags(item:EventItem):EventTag[]{if(item.target)return ['REQUIRED'];if(item.priority==='PRIORITY')return item.key.includes('lantern')?['PREFERRED']:['PRIORITIZE','PREFERRED'];if(item.key==='al-fatih')return ['OPTIONAL','PRIORITIZE'];if(item.priority==='ENCOURAGED')return ['OPTIONAL','PREFERRED'];if(item.priority==='OPTIONAL')return ['OPTIONAL'];return ['PREFERRED'];}
export function eventTarget(item:EventItem){return item.target??(item.group==='Cannons'?item.preferred:undefined);}
export function eventMilestones(item:EventItem,quantity:number,completed:boolean){const target=eventTarget(item);return target?Math.min(4,Math.max(0,Math.floor(quantity*4/target))):completed?4:0;}
export const EVENT_SHIP_GUIDE=[
 {rate:'1st Rate',ships:['Huracan','12 Apostolov','Santisima Trinidad','Victory']},
 {rate:'2nd Rate',ships:['Redoubtable','Vasa','Neptuno','Montanes']},
 {rate:'3rd Rate',ships:['San Juan Nepomuceno','San Leandro','Bellona','Le Saint Louis','Deadfish'],tied:['Le Saint Louis','Deadfish']},
 {rate:'4th Rate',ships:['Friedrich Wilhelm','Constitution','Devourer','San Martin','Three Hierarchs','Essex']},
 {rate:'5th Rate',ships:['Diana','Rota','Buen Viento','Black Prince','Tie Long','Kwee Song']}
];
export const EVENT_CREW_GUIDE='Use this standard build approach for any ship used in the event. The example build below is based on a Huracan; adapt its equipment, ammunition and crew quantities to your chosen ship. Use enough Sailors (Seamen) to reach the shown 70% Seaman work speed, then fill the remaining crew with Mercenaries. The Huracan example uses 88 Seamen and 234 Mercenaries; your ship may need different numbers to maintain that target.';
export const EVENT_LEADERBOARD_SQL=`SELECT p.user_id,p.display_name,p.last_rank,COUNT(i.item_key) FILTER(WHERE i.completed)::integer completed_count,COALESCE(SUM(CASE WHEN i.completed THEN CASE WHEN i.already_owned THEN 1 ELSE 2 END ELSE 0 END),0)::int AS score_half_points,MAX(i.completed_at) FILTER(WHERE i.completed) reached_at,ROW_NUMBER() OVER(ORDER BY COALESCE(SUM(CASE WHEN i.completed THEN CASE WHEN i.already_owned THEN 1 ELSE 2 END ELSE 0 END),0) DESC,MAX(i.completed_at) FILTER(WHERE i.completed) ASC NULLS LAST,p.joined_at ASC,p.user_id ASC)::integer rank FROM guild_event_participants p LEFT JOIN guild_event_items i ON i.campaign_id=p.campaign_id AND i.user_id=p.user_id AND i.item_key IN (${EVENT_ITEMS.map(i=>"'"+i.key+"'").join(',')}) WHERE p.campaign_id=$1 GROUP BY p.campaign_id,p.user_id,p.display_name,p.last_rank,p.joined_at ORDER BY rank`;
