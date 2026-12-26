/** How fast the API answered in the last 24 hours, or since it started. Kept in memory: one small row of counters for each minute. */
const MINUTES=1440;
/** Upper limits in milliseconds. The 95th percentile is read from these steps, so it is accurate to about 20%. */
const STEPS=[1,2,3,5,7,10,14,20,28,40,56,80,110,160,220,320,450,640,900,1300,1800,2600,3700,5200,7500,10_500,15_000,30_000,Infinity];
type Minute={at:number;count:number;errors:number;ms:number;steps:Uint32Array};
export class RequestMetrics{
  private minutes:(Minute|undefined)[]=new Array(MINUTES);
  constructor(readonly startedAt=Date.now()){}
  add(ms:number,failed:boolean,now=Date.now()){
    const at=Math.floor(now/60_000),i=at%MINUTES;let m=this.minutes[i];
    if(!m||m.at!==at)m=this.minutes[i]={at,count:0,errors:0,ms:0,steps:new Uint32Array(STEPS.length)};
    m.count++;m.ms+=ms;if(failed)m.errors++;
    m.steps[STEPS.findIndex(limit=>ms<=limit)]++;
  }
  summary(now=Date.now()){
    const from=Math.floor(now/60_000)-MINUTES,steps=new Array<number>(STEPS.length).fill(0);let count=0,errors=0,ms=0;
    for(const m of this.minutes)if(m&&m.at>from){count+=m.count;errors+=m.errors;ms+=m.ms;m.steps.forEach((n,i)=>{steps[i]!+=n;});}
    let p95Ms:number|null=null;
    if(count){let left=Math.ceil(count*.95);const i=steps.findIndex(n=>(left-=n)<=0);p95Ms=STEPS[i]===Infinity?30_000:STEPS[i]!;}
    return {count,avgMs:count?Number((ms/count).toFixed(1)):null,p95Ms,errorRate:count?errors/count:0,since:new Date(Math.max(this.startedAt,now-MINUTES*60_000)).toISOString()};
  }
}
