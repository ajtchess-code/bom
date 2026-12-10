// Lets Discord features lean on the synced BOM wiki: deciding when an @mention is really a wiki question, and giving
// BOM Banter a few accurate facts to work with when a message names a ship, gun, port or guide.
const api=async(path:string,userId:string)=>{
  const base=(process.env.INTERNAL_API_URL??'http://127.0.0.1:4100').replace(/\/$/,'');
  const r=await fetch(`${base}/v1/wiki${path}`,{headers:{'x-internal-token':process.env.INTERNAL_API_TOKEN??'','x-discord-user-id':userId},signal:AbortSignal.timeout(4000)});
  if(!r.ok)throw new Error(`wiki ${r.status}`);return r.json();
};
const strip=(raw:string)=>String(raw??'').replace(/<@[!&]?\d+>|<#\d+>|<a?:\w+:\d+>|https?:\/\/\S+/g,' ').replace(/\s+/g,' ').trim();
/** Sounds like someone asking for information, however it's typed. */
export function wikiQuestionish(raw:string){
  const t=strip(raw).toLowerCase();
  return /\?/.test(t)||/^(what|whats|wat|wut|which|how|hw|where|when|who|is|are|can|does|do|should|tell|show|gimme|give|any1|anyone|explain)\b/.test(t)||/\b(stats?|armou?r|hp|health|speed|range|reload|damage|dmg|cost|price|craft|recipe|where to|how to|best|fastest|tankiest|vs|versus|compare|owns?|owner|protected|timer)\b/.test(t);
}
/** The wiki page a message is clearly about, or null. */
export async function wikiTopic(raw:string,userId:string,minScore=70){
  const q=strip(raw);if(q.length<3)return null;
  try{const d=await api(`/copy/search?q=${encodeURIComponent(q.slice(0,200))}&limit=2`,userId);const top=d.hits?.[0];return top&&top.score>=minScore?top:null;}catch{return null;}
}
/** A short, factual block for BOM Banter's prompt, so jokes about a ship or port get the numbers right. */
export async function wikiFactsContext(raw:string,userId:string){
  const top=await wikiTopic(raw,userId,80);if(!top)return '';
  try{const p=await api(`/copy/page?path=${encodeURIComponent(String(top.path).split('#')[0])}`,userId);
    const facts=(p.infobox??[]).slice(0,10).map(([k,v]:[string,string])=>`${k}: ${v}`).join('; ');
    return `\n\nWIKI FACTS (accurate; use them if relevant, never contradict them, never invent other numbers):\n${p.title}${facts?` — ${facts}`:''}${p.summary?`\n${String(p.summary).slice(0,400)}`:''}`;
  }catch{return '';}
}
