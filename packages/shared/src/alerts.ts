/** Messages about the bot's own problems. Admins choose a channel for each kind. */
export const ALERT_KINDS=[
  {kind:"CRASH",label:"Crashes and freezes",about:"A part of the bot stopped or no longer answered, and was started again."},
  {kind:"UPDATE",label:"Failed updates",about:"A new version could not be installed, so the previous one is still running."},
  {kind:"BACKUP",label:"Backups",about:"A nightly backup of the database failed."},
] as const;
export type AlertKind=(typeof ALERT_KINDS)[number]["kind"];
export type Alert={title:string;text:string;tone?:"problem"|"good"};
/** The Discord message (Components V2). It never pings anyone. */
export function alertMessage({title,text,tone="problem"}:Alert,at=Date.now()){
  const line=(content:string)=>({type:10,content:content.slice(0,1900)});
  return {flags:32768,allowed_mentions:{parse:[] as string[]},components:[{type:17,accent_color:tone==="good"?0x57f287:0xed4245,components:[
    line(`### ${title}`),line(text),line(`-# <t:${Math.floor(at/1000)}:f>`)]}]};
}
