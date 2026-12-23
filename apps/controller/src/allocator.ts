import { redis, keys } from "@bom/redis";

function diag(message:string,details:Record<string,unknown>){console.log(`[worker-lease] ${message} ${JSON.stringify(details)}`);}

type Candidate={workerId:string;score:number;heartbeat:any;lease:string|null;quarantine:string|null};
function scoreHeartbeat(h:any){
  if(!h)return -10_000;
  let score=100;
  score-=Math.min(35,Math.max(0,Number(h.lavalinkPingMs??h.ping??0))/20);
  score-=Math.min(25,Math.max(0,Number(h.eventLoopLagMs??0))/4);
  score-=Math.min(25,Math.max(0,Number(h.recentFailures??0))*6);
  score-=Math.min(15,Math.max(0,Number(h.reconnects??0))*2);
  if(Number.isFinite(Number(h.frameLossPct))&&Number(h.frameLossPct)>0)score-=Math.min(40,Number(h.frameLossPct)*10);
  if(Number.isFinite(Number(h.systemCpuPct))&&Number(h.systemCpuPct)>=75)score-=Math.min(20,(Number(h.systemCpuPct)-75));
  if(h.nodeReady===false)score-=80;
  return Math.round(score);
}

// Score candidates outside Redis, but select and reserve both sides in one operation.
const assignMusic=`
local room,prefix,cid,share=ARGV[1],ARGV[2],ARGV[3],ARGV[4]
local function get(k) return redis.call('get',k) end
local function worker(id,suffix) return 'music:worker:'..id..':'..suffix end
local function usable(id)
 return get(worker(id,'heartbeat')) and not get(worker(id,'quarantine'))
end
local function reserve(id)
 redis.call('set',worker(id,'lease'),room,'EX',45)
 redis.call('set',KEYS[1],id,'EX',45)
 if cid~='' then redis.call('set','music:voice-room:'..cid,room,'EX',86400) end
 return id
end
local old=get(KEYS[1])
if old then
 local key=worker(old,'lease')
 if get(key)==room then
  if usable(old) then return reserve(old) end
  redis.call('del',key)
 end
 redis.call('del',KEYS[1])
end
local owner=get(prefix..'channel:'..cid)
local idle=nil
for i=5,#ARGV do
 local id=ARGV[i]
 if usable(id) then
  local seat=get(prefix..'seat:'..id)
  local lease=get(worker(id,'lease'))
  if share=='1' and owner and seat==owner and get(prefix..'shared:'..id)==owner
     and (not lease or lease==owner) then return reserve(id) end
  if not idle and not seat and not lease then idle=id end
 end
end
if idle then return reserve(idle) end
return false`;

export async function allocateWorker(roomId:string, preferred?:string|null, traceId?:string,voiceChannelId?:string|null):Promise<string>{
  const existing=process.env.REDIS_URL?null:await redis.get(keys.roomWorker(roomId));
  if(existing){
    // Only reuse a bot that is still alive and healthy; a crashed or quarantined
    // bot would otherwise keep this room stuck until its lease expires.
    const [hb,quarantine]=await Promise.all([redis.get(keys.workerHeartbeat(existing)),redis.get(`music:worker:${existing}:quarantine`)]);
    if(hb&&!quarantine){diag("reusing existing worker",{traceId,roomId,workerId:existing});return existing;}
    diag("dropping stale room mapping",{traceId,roomId,workerId:existing,online:Boolean(hb),quarantined:Boolean(quarantine)});
    await redis.del(keys.roomWorker(roomId));
    if(await redis.get(keys.workerLease(existing))===roomId)await redis.del(keys.workerLease(existing));
  }
  const count=Math.min(8,Math.max(1,Number(process.env.WORKER_COUNT??8)));
  const reserved=await redis.get(`music:radio:reserved:${process.env.DISCORD_GUILD_ID??''}`).catch(()=>null);
  const ids=Array.from({length:count},(_,i)=>String(i+1)).filter(id=>!reserved|| (preferred==='8'?id==='8':id!=='8'));
  if(reserved&&preferred==='8'&&count<8)throw new Error('BOM Radio requires Music account 8 to be running.');
  const rows:Candidate[]=await Promise.all(ids.map(async workerId=>{
    const [hbRaw,lease,quarantine]=await Promise.all([
      redis.get(keys.workerHeartbeat(workerId)),redis.get(keys.workerLease(workerId)),redis.get(`music:worker:${workerId}:quarantine`)
    ]);
    let heartbeat:any=null;try{heartbeat=hbRaw?JSON.parse(hbRaw):null;}catch{}
    return {workerId,score:scoreHeartbeat(heartbeat)+(preferred===workerId?15:0),heartbeat,lease,quarantine};
  }));
  const candidates=rows.filter(x=>x.heartbeat&&!x.lease&&!x.quarantine).sort((a,b)=>b.score-a.score||Number(a.workerId)-Number(b.workerId));
  if(process.env.REDIS_URL){
    const ranked=rows.filter(x=>x.heartbeat&&!x.quarantine).sort((a,b)=>b.score-a.score||Number(a.workerId)-Number(b.workerId));
    const prefix="misfit:"+process.env.DISCORD_GUILD_ID+":";
    const share=process.env.MISFIT_NODELINK==="1"&&voiceChannelId?"1":"0";
    const id=await redis.eval(assignMusic,1,keys.roomWorker(roomId),roomId,prefix,voiceChannelId||"",share,...ranked.map(x=>x.workerId));
    if(id){diag("assigned worker",{traceId,roomId,workerId:id});return String(id);}
  }else for(const c of candidates){
    const ok=await redis.set(keys.workerLease(c.workerId),roomId,"EX",45,"NX");
    if(!ok)continue;
    await redis.set(keys.roomWorker(roomId),c.workerId,"EX",45);
    diag("assigned worker",{traceId,roomId,workerId:c.workerId,healthScore:c.score,preferred:preferred??null});
    return c.workerId;
  }
  console.warn(`[worker-lease] no worker available ${JSON.stringify({traceId,roomId,preferred:preferred??null,candidates:rows.map(x=>({workerId:x.workerId,score:x.score,lease:x.lease,quarantined:Boolean(x.quarantine),online:Boolean(x.heartbeat)}))})}`);
  throw new Error("All music bots are busy in other voice channels right now. Try again when one frees up.");
}

export async function quarantineWorker(workerId:string,reason:string,seconds=60){
  await redis.set(`music:worker:${workerId}:quarantine`,reason.slice(0,240),"EX",Math.max(15,seconds));
  diag("worker quarantined",{workerId,reason,seconds});
}
export async function clearWorkerQuarantine(workerId:string){await redis.del(`music:worker:${workerId}:quarantine`);}

export async function renewRoomLease(roomId:string,workerId:string){
  if(process.env.REDIS_URL){
    await redis.eval(`if redis.call('get',KEYS[1])==ARGV[1] and redis.call('get',KEYS[2])==ARGV[2] then
      redis.call('expire',KEYS[1],45) redis.call('expire',KEYS[2],45) end return 1`,2,keys.workerLease(workerId),keys.roomWorker(roomId),roomId,workerId);
    return;
  }
  const lease=await redis.get(keys.workerLease(workerId));
  if(lease===roomId){ await redis.expire(keys.workerLease(workerId),45); await redis.set(keys.roomWorker(roomId),workerId,"EX",45); }
}
export async function releaseWorker(roomId:string,workerId?:string){
  const mapped=await redis.get(keys.roomWorker(roomId));
  const id=workerId??mapped;
  if(id&&process.env.REDIS_URL){
    await redis.eval(`if redis.call('get',KEYS[1])==ARGV[1] then redis.call('del',KEYS[1]) end
      if redis.call('get',KEYS[2])==ARGV[2] then redis.call('del',KEYS[2]) end return 1`,2,keys.workerLease(id),keys.roomWorker(roomId),roomId,id);
    return;
  }
  let changed=false;
  if(id){
    const lease=await redis.get(keys.workerLease(id));
    if(lease===roomId){await redis.del(keys.workerLease(id));changed=true;}
  }
  if(mapped&&(!id||mapped===id)){await redis.del(keys.roomWorker(roomId));changed=true;}
  if(id&&changed)diag("released worker",{roomId,workerId:id});
}
