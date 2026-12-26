/** Hosting paid by donations. Days are counted on the guild's calendar, US Central. */
export type HostingState={days:number;manual:boolean;untilBill:number;funded:number;paidUntil:string;coveredUntil:string;balance:number;cost:number};
const DAY=86_400_000;
export const centralDate=(now:Date=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const at=(date:string)=>Date.parse(date.slice(0,10)+'T00:00:00Z');
export const nextMonth=(date:string)=>{const d=new Date(at(date));return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,Math.min(d.getUTCDate(),28))).toISOString().slice(0,10);};
/** Days until the next bill, plus the days that the donations on hand pay for after it. */
export function hostingState(paidUntil:string,cost:number,balance:number,now:Date=new Date(),manualUntil?:string|null):HostingState{
  const untilBill=Math.max(0,Math.round((at(paidUntil)-at(centralDate(now)))/DAY)),left=Math.max(0,balance);
  let covered=paidUntil.slice(0,10),money=left;
  while(money>=cost){covered=nextMonth(covered);money-=cost;}
  covered=new Date(at(covered)+Math.floor(money/cost*(at(nextMonth(covered))-at(covered))/DAY)*DAY).toISOString().slice(0,10);
  const funded=Math.round((at(covered)-at(paidUntil))/DAY);
  const days=manualUntil?Math.max(0,Math.round((at(manualUntil)-at(centralDate(now)))/DAY)):untilBill+funded;
  return {days,manual:Boolean(manualUntil),untilBill,funded,paidUntil:paidUntil.slice(0,10),coveredUntil:manualUntil||covered,balance:left,cost};
}
export const longDate=(date:string)=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'}).format(at(date));
export const money=(amount:number|string,currency='USD')=>{try{return new Intl.NumberFormat('en-US',{style:'currency',currency}).format(Number(amount));}catch{return `${Number(amount).toFixed(2)} ${currency}`;}};
/** A bar of blocks. It is full at three months. */
export const hostingBar=(days:number,full=90,size=18)=>{const on=Math.min(size,days>0?Math.max(1,Math.round(days/full*size)):0);return '▰'.repeat(on)+'▱'.repeat(size-on);};
/** What the public list shows for a PayPal name: the first name and one initial. */
export function publicName(name:string){const parts=name.trim().split(/\s+/).filter(p=>/[\p{L}\p{N}]/u.test(p));return parts.length<2?parts[0]??'Anonymous':`${parts[0]} ${/[\p{L}\p{N}]/u.exec(parts.at(-1)!)![0].toUpperCase()}.`;}
