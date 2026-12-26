import {db,oneOrNone} from './index.js';
/** What hosting costs, the day of the next bill, and the donations (in US dollars) that are still on hand. */
export async function hostingRow(guildId:string):Promise<any>{
  await db.query(`INSERT INTO hosting_settings(guild_id,paid_until) VALUES($1,(date_trunc('month',now() AT TIME ZONE 'America/Chicago')+interval '1 month')::date) ON CONFLICT DO NOTHING`,[guildId]);
  return oneOrNone<any>(`SELECT s.*,to_char(s.manual_until,'YYYY-MM-DD') manual_until,to_char(s.paid_until,'YYYY-MM-DD') paid_until,s.monthly_cost::float cost,
    ((SELECT COALESCE(sum(amount),0) FROM donations WHERE guild_id=$1 AND status='COUNTED' AND currency='USD')-(SELECT COALESCE(sum(from_donations),0) FROM hosting_payments WHERE guild_id=$1))::float balance
    FROM hosting_settings s WHERE guild_id=$1`,[guildId]);
}
/** The owner pays the host on each bill's day. Donations on hand go towards that bill first. */
export async function settleHosting(guildId:string,today:string,next:(date:string)=>string){
  for(let i=0;i<120;i++){
    const s=await hostingRow(guildId);if(s.paid_until>today)return s;
    await db.query(`WITH paid AS (INSERT INTO hosting_payments(guild_id,month,cost,from_donations) VALUES($1,$2::date,$3::numeric,$4::numeric) ON CONFLICT DO NOTHING)
      UPDATE hosting_settings SET paid_until=$5::date WHERE guild_id=$1 AND paid_until=$2::date`,[guildId,s.paid_until,s.cost,Math.max(0,Math.min(s.cost,s.balance)).toFixed(2),next(s.paid_until)]);
  }
  return hostingRow(guildId);
}
