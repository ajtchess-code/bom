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

/** Editable starting point. Only Save and post sends these rules to Discord. */
export const BOM_RULES:ServerRule[]=[
  {
    title:"Don’t be a dick",
    summary:"Banter is welcome. Know when to stop and take responsibility when you cross the line.",
    details:"We give each other a hard time here. If someone asks you to knock it off, knock it off. If a crewmate makes a bad call, tell them what went wrong and how to fix it. Nobody needs ten people piling on while they’re trying to learn."
  },
  {
    title:"Don’t grief other guilds",
    summary:"Leave other guilds’ signup sheets, Discord servers and events alone.",
    details:"Fight them as hard as you like on the water. Fake signups, changing someone else’s roster, flooding their channels or jumping into their voice chat to disrupt a fight are out of bounds. That goes for allies, rivals and the guild that just sank you."
  },
  {
    title:"Give active fights the channel",
    summary:"Move side conversations to another voice channel or grab a ship and go help.",
    details:"If someone starts calling targets or asking for backup, pause the story so the crew can hear. Take the conversation to another channel if you want to keep talking. Better yet, ask where they need you and sail over."
  },
  {
    title:"Earn your port battle spot",
    summary:"Sign up in advance and help with the tension fight. Showing up at battle time guarantees nothing.",
    details:"A port battle starts with the work it takes to open it. Help build or defend tension, put your name on the signup sheet and check your assignment. If your plans change, update your signup so the fleet can fill the spot. A last-minute arrival doesn’t bump someone who helped get us there."
  },
  {
    title:"Keep port battle callouts short",
    summary:"Let the fleet commander finish. Give useful information quickly and mute background noise.",
    details:"Say what you see, where it is and what you need. “Two pushing left, need help” gives the fleet something to act on. Once the call is heard, clear the mic. If you spill guacamole on your keyboard, mute yourself and save the incident report for after the battle."
  },
  {
    title:"Keep chat PvP out of general",
    summary:"Take salty screenshots and trash talk to #Hall-of-Salt inside our Discord.",
    details:"You wear the BOM tag in public. If someone tries to bait you in general chat, let them have the last word. Bring the screenshot to #Hall-of-Salt if the crew would get a laugh out of it. Keep it in-house and leave the other player alone."
  }
];

export function initialRuleDraft<T extends {rules:ServerRule[];revision:number;posted:boolean}>(saved:T){
  return saved.revision===1&&!saved.posted&&!saved.rules.length?{...saved,rules:BOM_RULES}:saved;
}
