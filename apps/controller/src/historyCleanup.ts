/** Once a day, removes old measurements and finished jobs that nothing reads any more. Guild history, such as battles, music listening and the audit log, stays. */
import {db} from "@bom/db";

export const KEPT_DAYS:{table:string;days:number;only?:string}[]=[
  {table:"worker_health_history",days:14},
  {table:"music_metrics",days:30},
  {table:"dashboard_performance_samples",days:30},
  {table:"bom_banter_activity",days:30},
  {table:"misfit_action_receipts",days:30},
  {table:"platform_jobs",days:60,only:"status NOT IN ('QUEUED','RUNNING')"},
  {table:"dm_delivery_history",days:180},
  {table:"platform_events",days:365},
];
const BATCH=5000,pause=(ms:number)=>new Promise(done=>setTimeout(done,ms));
/** Small steps, so that the first run, which may find a year of rows, does not slow the bot down. */
export async function cleanHistory(rest=250){
  const removed:Record<string,number>={};
  for(const {table,days,only} of KEPT_DAYS){
    for(;;){
      const r=await db.query(`DELETE FROM ${table} WHERE ctid=ANY(ARRAY(SELECT ctid FROM ${table} WHERE created_at<CURRENT_TIMESTAMP-INTERVAL '${days} days'${only?` AND ${only}`:""} LIMIT ${BATCH}))`);
      if(r.rowCount)removed[table]=(removed[table]??0)+r.rowCount;
      if(r.rowCount<BATCH)break;
      await pause(rest);
    }
  }
  return removed;
}
export function installHistoryCleanup(){
  const run=()=>void cleanHistory().then(removed=>{if(Object.keys(removed).length)console.log("[history] old rows removed",removed);}).catch(error=>console.warn("[history] clean-up failed",error));
  setTimeout(run,15*60_000).unref();
  setInterval(run,24*3_600_000).unref();
}
