/**
 * Donations towards hosting. PayPal payments are read from the owner's account with PayPal's Transaction Search,
 * which also lists PayPal.me and Donate payments. They count only after the owner says so in a DM or here.
 */
import {randomUUID} from 'node:crypto';
import {db,decryptCredential,encryptCredential,hostingRow,many,settleHosting} from '@bom/db';
import {centralDate,hostingState,nextMonth} from '@bom/shared';
import {z} from 'zod';

const API=(process.env.PAYPAL_API_BASE_URL??'https://api-m.paypal.com').replace(/\/$/,'');
const fail=(message:string,status=400)=>Object.assign(new Error(message),{statusCode:status});
const DAY=86_400_000;

async function token(id:string,secret:string){
  const r=await fetch(API+'/v1/oauth2/token',{method:'POST',headers:{authorization:'Basic '+Buffer.from(`${id}:${secret}`).toString('base64'),'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',signal:AbortSignal.timeout(20_000)});
  const b:any=await r.json().catch(()=>({}));
  if(r.status===401)throw fail('PayPal did not accept this client ID and secret. Copy both from the same Live app.');
  if(!r.ok||!b.access_token)throw fail(`PayPal could not be reached (${r.status}). Try again later.`,502);
  return String(b.access_token);
}
/** Money that came in from a person: payments (T00..), completed, with a positive amount. */
export function incoming(details:any[]){
  return details.flatMap((d:any)=>{
    const t=d.transaction_info??{},p=d.payer_info??{},amount=Number(t.transaction_amount?.value);
    if(!/^T00/.test(String(t.transaction_event_code??''))||t.transaction_status!=='S'||!(amount>0)||!t.transaction_id)return [];
    const n=p.payer_name??{},name=String(n.alternate_full_name??[n.given_name,n.surname].filter(Boolean).join(' ')).trim();
    return [{id:String(t.transaction_id),name:(name||'Unknown').slice(0,100),amount,currency:String(t.transaction_amount.currency_code??'USD').slice(0,3),note:String(t.transaction_note??t.transaction_subject??'').trim().slice(0,300),at:new Date(t.transaction_initiation_date??Date.now()).toISOString()}];
  });
}
async function search(bearer:string,from:number,to:number){
  const found:any[]=[];
  // PayPal answers for at most 31 days at a time.
  for(let start=from;start<to;start+=30*DAY){
    for(let page=1,pages=1;page<=pages&&page<=20;page++){
      const q=new URLSearchParams({start_date:new Date(start).toISOString().slice(0,19)+'Z',end_date:new Date(Math.min(to,start+30*DAY)).toISOString().slice(0,19)+'Z',fields:'transaction_info,payer_info',page_size:'100',page:String(page)});
      const r=await fetch(`${API}/v1/reporting/transactions?${q}`,{headers:{authorization:'Bearer '+bearer},signal:AbortSignal.timeout(30_000)}),b:any=await r.json().catch(()=>({}));
      if(r.status===403)throw fail('This PayPal app may not read your payments yet. In the app, turn on Transaction Search under Features, and wait a few hours until PayPal has switched it on.');
      if(!r.ok)throw fail(`PayPal could not list the payments: ${String(b.message??r.status).slice(0,200)}`,502);
      pages=Number(b.total_pages??1);found.push(...incoming(b.transaction_details??[]));
    }
  }
  return found;
}
let checking:Promise<number>|null=null;
/** Reads new payments. Returns how many were found. */
export function checkPayPal(guildId:string){return checking??=run(guildId).finally(()=>{checking=null;});}
async function run(guildId:string){
  const s=await hostingRow(guildId);if(!s.paypal_client_id||!s.paypal_secret)return 0;
  try{
    // PayPal lists a payment up to three hours after it was made, so look back a little each time.
    const now=Date.now(),from=Math.max(new Date(s.paypal_from).getTime(),s.paypal_checked_at?new Date(s.paypal_checked_at).getTime()-2*DAY:0),list=from<now?await search(await token(s.paypal_client_id,decryptCredential(s.paypal_secret)),from,now):[];
    let added=0;
    for(const p of list){
      if(Date.parse(p.at)<new Date(s.paypal_from).getTime())continue;
      // Someone who gave before keeps the name that was chosen for them.
      const r=await db.query(`INSERT INTO donations(id,guild_id,source,external_id,donor_name,shown_name,user_id,amount,currency,note,donated_at)
        SELECT $1,$2,'PAYPAL',$3,$4,b.shown_name,b.user_id,$5,$6,$7,$8 FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT shown_name,user_id FROM donations WHERE guild_id=$2 AND source='PAYPAL' AND status='COUNTED' AND lower(donor_name)=lower($4::text) ORDER BY donated_at DESC LIMIT 1) b ON true
        ON CONFLICT(guild_id,external_id) DO NOTHING`,[randomUUID(),guildId,p.id,p.name,p.amount,p.currency,p.note,p.at]);
      added+=r.rowCount;
    }
    await db.query('UPDATE hosting_settings SET paypal_checked_at=now(),paypal_error=NULL WHERE guild_id=$1',[guildId]);
    return added;
  }catch(e:any){await db.query('UPDATE hosting_settings SET paypal_error=$2 WHERE guild_id=$1',[guildId,String(e.message??e).slice(0,300)]);throw e;}
}

export function registerDonations(app:any,{guildId,requireAdmin,userId}:{guildId:string;requireAdmin:any;userId:(req:any)=>string}){
  const id=z.string().uuid(),day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Choose a date.'),amount=z.coerce.number().positive('Enter an amount.').max(1_000_000).transform(n=>Math.round(n*100)/100),name=z.string().trim().max(60);
  const admin=(run:(req:any,reply:any)=>Promise<any>)=>async(req:any,reply:any)=>{
    if(!await requireAdmin(req,reply))return;
    try{return await run(req,reply);}catch(e:any){
      if(e instanceof z.ZodError)return reply.code(400).send({error:'invalid_request',message:e.issues[0]?.message??'Check what you entered.'});
      if(e.statusCode)return reply.code(e.statusCode).send({error:'donations_error',message:e.message});throw e;}
  };
  const view=async(req:any)=>{
    const s=await settleHosting(guildId,centralDate(),nextMonth),state=hostingState(s.paid_until,s.cost,s.balance,new Date(),s.manual_until),donations=await many<any>(`SELECT id,source,donor_name,shown_name,user_id,amount::float amount,currency,note,donated_at,status FROM donations WHERE guild_id=$1 ORDER BY (status='PENDING') DESC,donated_at DESC LIMIT 500`,[guildId]);
    return {state,donations,approver:s.approver_id,me:userId(req),paypal:s.paypal_client_id?{app:'…'+String(s.paypal_client_id).slice(-6),from:s.paypal_from,checkedAt:s.paypal_checked_at,error:s.paypal_error}:null};
  };
  app.get('/v1/donations',admin(view));
  app.put('/v1/donations/hosting-days',admin(async req=>{
    const {days}=z.object({days:z.number().int().min(0).max(36500).nullable()}).parse(req.body);
    await hostingRow(guildId);
    await db.query(`UPDATE hosting_settings SET manual_until=$2::date+$3::integer,updated_by=$4,updated_at=now()
      WHERE guild_id=$1`,[guildId,centralDate(),days,userId(req)]);
    return view(req);
  }));
  app.put('/v1/donations/settings',admin(async req=>{
    const b=z.object({cost:amount,paidUntil:day}).parse(req.body??{});await hostingRow(guildId);
    await db.query('UPDATE hosting_settings SET monthly_cost=$2,paid_until=$3,updated_by=$4,updated_at=now() WHERE guild_id=$1',[guildId,b.cost,b.paidUntil,userId(req)]);return view(req);
  }));
  app.put('/v1/donations/approver',admin(async req=>{await hostingRow(guildId);await db.query('UPDATE hosting_settings SET approver_id=$2 WHERE guild_id=$1',[guildId,userId(req)]);return view(req);}));
  app.put('/v1/donations/paypal',admin(async req=>{
    const b=z.object({clientId:z.string().trim().min(20,'Enter the client ID.').max(200),secret:z.string().trim().min(20,'Enter the secret.').max(200),from:day}).parse(req.body??{});
    const from=new Date(b.from+'T06:00:00Z');if(from.getTime()<Date.now()-3*365*DAY)throw fail('PayPal lists payments of the last three years.');
    // Only save what works.
    await search(await token(b.clientId,b.secret),Date.now()-DAY,Date.now());
    await hostingRow(guildId);
    await db.query('UPDATE hosting_settings SET paypal_client_id=$2,paypal_secret=$3,paypal_from=$4,paypal_checked_at=NULL,paypal_error=NULL,approver_id=COALESCE(approver_id,$5),updated_by=$5,updated_at=now() WHERE guild_id=$1',[guildId,b.clientId,encryptCredential(b.secret),from.toISOString(),userId(req)]);
    await checkPayPal(guildId);return view(req);
  }));
  app.delete('/v1/donations/paypal',admin(async req=>{await db.query('UPDATE hosting_settings SET paypal_client_id=NULL,paypal_secret=NULL,paypal_error=NULL WHERE guild_id=$1',[guildId]);return view(req);}));
  app.post('/v1/donations/check',admin(async req=>{const added=await checkPayPal(guildId);return {...await view(req),added};}));
  app.post('/v1/donations',admin(async req=>{
    const b=z.object({name:name.min(1,'Enter a name.'),userId:z.string().regex(/^\d{15,22}$/).nullable().default(null),amount,date:day,note:z.string().trim().max(300).default('')}).parse(req.body??{});
    await db.query(`INSERT INTO donations(id,guild_id,source,donor_name,shown_name,user_id,amount,note,donated_at,status,decided_by,decided_at) VALUES($1,$2,'MANUAL',$3,$3,$4,$5,$6,$7,'COUNTED',$8,now())`,[randomUUID(),guildId,b.name,b.userId,b.amount,b.note,b.date+'T18:00:00Z',userId(req)]);return view(req);
  }));
  app.patch('/v1/donations/:id',admin(async req=>{
    const b=z.object({shownName:name.optional(),amount:amount.optional(),currency:z.string().regex(/^[A-Z]{3}$/).optional(),status:z.enum(['COUNTED','IGNORED']).optional()}).parse(req.body??{});
    const r=await db.query(`UPDATE donations SET shown_name=COALESCE($3::text,shown_name),amount=COALESCE($4::numeric,amount),currency=COALESCE($5::text,currency),status=COALESCE($6::text,status),decided_by=$7,decided_at=now() WHERE guild_id=$1 AND id=$2`,[guildId,id.parse(req.params.id),b.shownName??null,b.amount??null,b.currency??null,b.status??null,userId(req)]);
    if(!r.rowCount)throw fail('This donation no longer exists.',404);return view(req);
  }));
  // A PayPal payment stays on record as ignored, or the next check would bring it back.
  app.delete('/v1/donations/:id',admin(async req=>{await db.query(`DELETE FROM donations WHERE guild_id=$1 AND id=$2 AND source='MANUAL'`,[guildId,id.parse(req.params.id)]);return view(req);}));

  const tick=()=>void checkPayPal(guildId).catch(e=>app.log?.warn?.({err:{message:e.message}},'PayPal check failed'));
  const timer=setInterval(tick,10*60_000);timer.unref();setTimeout(tick,45_000).unref();app.addHook('onClose',async()=>clearInterval(timer));
}
