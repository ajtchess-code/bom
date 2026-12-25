/** The panels in an application channel, made with Discord's Components V2. */
import {MessageFlags} from 'discord.js';
import {asLang,languageName,words} from './recruitmentText.js';

export const VOUCH_ROLE=process.env.VOUCH_ROLE_ID||'1279444726277341184';
export const OPEN=['RECRUITER_REVIEW'];
const GOLD=0xD9AA3C,GREEN=0x23A55A,RED=0xDA373C,GRAY=0x80848E;
const text=(content:string)=>({type:10,content});
const line={type:14,divider:true,spacing:1};
const button=(style:number,label:string,custom_id:string)=>({type:2,style,label,custom_id});
const row=(...components:any[])=>({type:1,components});
export const box=(accent_color:number,...components:any[])=>({type:17,accent_color,components:components.filter(Boolean)});
/** No panel pings anyone unless it says so. */
export const panel=(components:any[],allowedMentions:any={parse:[]})=>({flags:MessageFlags.IsComponentsV2 as const,components,allowedMentions});
const colour=(status:string)=>status==='ACCEPTED'?GREEN:status==='DECLINED'?RED:OPEN.includes(status)?GOLD:GRAY;

/** The answers, for recruiters. One message can hold 4000 characters, so long answers take more than one. */
export function answerPanels(app:any,answers:{label:string;value:string}[]){
  const head=`## ${String(app.captain_name).slice(0,100)}\n<@${app.user_id}> · Rank ${app.game_rank??'not given'}\n${String(app.timezone??'')}`,parts:string[]=[head];
  for(const a of answers)for(let v=a.value.trim(),first=true;v;first=false){
    const at=v.length>1800?Math.max(v.lastIndexOf(' ',1800),900):v.length;parts.push(`${first?`**${a.label}**\n`:''}${v.slice(0,at)}`);v=v.slice(at).trim();
  }
  const messages:any[]=[];let now:any[]=[],length=0;
  for(const part of parts){
    if(length+part.length>3800){messages.push(now);now=[];length=0;}
    if(now.length)now.push(line);now.push(text(part));length+=part.length;
  }
  return [...messages,now].map(parts=>panel([box(GOLD,...parts)]));
}
/** For the applicant, in their language. */
export function applicantPanel(app:any){
  const w=words(app.language),open=OPEN.includes(app.status);
  return panel([box(colour(app.status),
    text(`## ${w.title}\n${open?w.received:(w as any)[app.status]??w.received}${open&&app.assigned_recruiter_id?`\n${w.recruiter(`<@${app.assigned_recruiter_id}>`)}`:''}`),
    open&&app.waiting_on==='APPLICANT'&&text(w.hours),
    open&&w.translated&&text(`-# ${w.translated}`),
    open&&row(button(2,w.withdraw,`recruitment:withdraw:${app.id}`)))]);
}
/** For recruiters and for members who can vouch, in English. */
export function recruiterPanel(app:any,responses:{id:string;name:string;category:string}[]){
  const lang=asLang(app.language==='en'?app.screening?.translationLanguage:app.language),open=OPEN.includes(app.status),earlier=Number(app.screening?.previousApplicationCount??0),made=Date.parse(app.screening?.discordAccountCreatedAt??'');
  const facts=[`Recruiter: ${app.assigned_recruiter_id?`<@${app.assigned_recruiter_id}>`:'nobody yet'}`,...(earlier?[`Applied before: ${earlier} ${earlier===1?'time':'times'}`]:[]),...(Number.isFinite(made)?[`Discord account made <t:${Math.floor(made/1000)}:R>`]:[]),
    ...(lang==='en'?[]:[`Speaks ${languageName(lang)}. Write in English: your messages are translated for the applicant and theirs reach you in English.`])];
  if(!open)return panel([box(colour(app.status),text(`## Recruiters\nThis application was ${String(app.status).toLowerCase()}${app.decision_by?` by <@${app.decision_by}>`:''}.`))]);
  const menus=[];
  for(let i=0;i<responses.length&&i<75;i+=25)menus.push(row({type:3,custom_id:`recruitment:response:${app.id}:${i}`,placeholder:i?`More canned responses (${i+1} to ${Math.min(i+25,responses.length)})`:'Send a canned response',options:responses.slice(i,i+25).map(r=>({label:String(r.name).slice(0,100),value:String(r.id)}))}));
  return panel([
    box(GOLD,text(`## Recruiters\n${facts.join('\n')}`),line,
      row(button(1,'Create Interview Voice Channel',`recruitment:quick:${app.id}:voice`),...(lang==='en'?[]:[button(2,'Show Original Answers',`recruitment:original:${app.id}`)])),
      row(button(3,'Accept into BOM',`recruitment:quick:${app.id}:accept`),button(3,'Accept into BoM 2',`recruitment:quick:${app.id}:accept2`),button(4,'Decline',`recruitment:quick:${app.id}:decline`),button(2,'Close Ticket',`recruitment:quick:${app.id}:close`)),
      ...menus),
    box(0x5865F2,text(`## Vouch\n<@&${VOUCH_ROLE}>: do you know this applicant? Your vouch goes to the recruiters, not into this channel.`),
      row(button(3,'Vouch For Applicant',`recruitment:vouch:${app.id}:for`),button(4,'Vouch Against Applicant',`recruitment:vouch:${app.id}:against`)))]);
}
export function vouchPanel(app:any,by:string,support:boolean,note:string,recruiters:string[],link:string|null){
  return panel([
    ...(recruiters.length?[text(recruiters.map(r=>`<@&${r}>`).join(' '))]:[]),
    box(support?GREEN:RED,text(`## Vouch ${support?'for':'against'} ${String(app.captain_name).slice(0,100)}\nApplicant: <@${app.user_id}>\nFrom: <@${by}>`),line,text(note.slice(0,2000)),
      link&&row({type:2,style:5,label:'Open Application',url:link}))],{parse:[],roles:recruiters});
}
export const notice=(message:string,mentions?:any,accent=GOLD)=>panel([box(accent,text(message.slice(0,3900)))],mentions);
