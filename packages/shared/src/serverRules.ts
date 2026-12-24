/** Server rules: a short version that everyone sees, and the full text behind it, in Discord's collapsible part. */
export type ServerRule={title:string;summary:string;details:string};
export type RulesPanel={title:string;intro:string;rules:ServerRule[]};
/** Discord's limits: a label or description has 100 characters. The label also holds the number of the rule. */
export const RULE_LIMITS={title:90,summary:100,details:1800,intro:1000,panelTitle:100,rules:40};
/** Rules saved before they had parts are one text. */
export function toRule(raw:any):ServerRule{
  if(raw&&typeof raw==='object')return {title:String(raw.title??'').trim(),summary:String(raw.summary??'').trim(),details:String(raw.details??'').trim()};
  const text=String(raw??'').trim();if(text.length<=RULE_LIMITS.title)return {title:text,summary:'',details:''};
  const sentence=text.match(/^.{3,90}?[.!?:](?=\s)/s)?.[0]??text.slice(0,RULE_LIMITS.title).replace(/\s+\S*$/,'');
  return {title:sentence.replace(/[.:]$/,'').trim(),summary:'',details:text};
}
/** The rule as one text, for the bot's answers. */
export const ruleText=(raw:any)=>{const r=toRule(raw);return [r.title,r.summary,r.details].filter(Boolean).join('. ').replace(/([.!?])\. /g,'$1 ');};
const COLLAPSIBLE=24,text=(content:string)=>({type:10,content});
/**
 * One or more Components V2 messages. A message holds at most 40 components and 4000 characters.
 * `plain` writes everything out, for a server where Discord does not take the collapsible part.
 */
export function rulesMessages({title,intro,rules}:RulesPanel,plain=false){
  const pages:any[][]=[];let parts:any[]=[],size=0,count=0;
  const room=(chars:number,components:number)=>{if(parts.length&&(size+chars>3800||count+components>36)){pages.push(parts);parts=[];size=0;count=0;}size+=chars;count+=components;};
  const head=`# ${title||'Server Rules'}${intro?`\n${intro}`:''}`;room(head.length,2);parts.push(text(head),{type:14,divider:true,spacing:1});
  rules.map(toRule).filter(r=>r.title).forEach((r,i)=>{
    const label=`${i+1}. ${r.title}`.slice(0,100),chars=label.length+r.summary.length+r.details.length+8;
    if(!r.details||plain){room(chars,1);parts.push(text([`**${label}**`,r.summary,r.details].filter(Boolean).join('\n')));return;}
    room(chars,2);
    const item={label,...(r.summary?{description:r.summary.slice(0,100)}:{}),expanded:false,components:[text(r.details)]},last=parts.at(-1);
    // Neighbouring rules share one part, which holds up to ten.
    if(last?.type===COLLAPSIBLE&&last.items.length<10)last.items.push(item);else parts.push({type:COLLAPSIBLE,items:[item]});
  });
  pages.push(parts);
  return pages.map(components=>[{type:17,accent_color:0xd9a441,components}]);
}
