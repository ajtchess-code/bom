/** Questions to the wiki in Discord: /wiki, replies in the ask channels, and corrections. */
import {TextInputBuilder,TextInputStyle,ActionRowBuilder,ModalBuilder,MessageFlags} from 'discord.js';
import {oneOrNone} from '@bom/db';
import {correctionStatement,factualCorrection} from './assistantIntent.js';
import {registerConversationMatcher,conversationOwner,rememberConversationReply} from './conversationRouter.js';
import {banterShouldDeferToWiki,banterOwnsMention} from './banter.js';
import {wikiQuestionish,wikiTopic} from './wikiFacts.js';
import {simpleEphemeral} from './ui.js';
import {deferInteractionReply,editInteractionReply} from './interactionReply.js';
import {guildId,client,hasDashboardAdmin} from './bot.js';
import {ephem} from './privateReplies.js';

export async function wikiApi(path:string,userId:string,init:RequestInit={}){
  const base=(process.env.INTERNAL_API_URL??"http://127.0.0.1:4100").replace(/\/$/,"");
  const headers=new Headers(init.headers);headers.set("x-internal-token",process.env.INTERNAL_API_TOKEN??"");headers.set("x-discord-user-id",userId);if(init.body&&!headers.has("content-type"))headers.set("content-type","application/json");
  const r=await fetch(`${base}/v1/wiki${path}`,{...init,headers,signal:AbortSignal.timeout(120_000)});const text=await r.text();let body:any={};try{body=text?JSON.parse(text):{};}catch{body={error:text||`HTTP ${r.status}`};}if(!r.ok)throw Object.assign(new Error(body?.message??body?.error??`Wiki request failed (${r.status})`),{status:r.status,body});return body;
}
const wikiPassiveCooldown=new Map<string,number>();
let wikiConversationSettingsCache:{expires:number;enabled:boolean;channels:string[];cooldown:number}|null=null;
function wikiAnswerTitle(intent:string){const x=String(intent??'');if(x==='economics.profit')return 'Trade calculation';if(x.startsWith('history.'))return 'What changed';if(x==='compare')return 'Comparison';if(x==='reverse_lookup')return 'Wiki lookup';if(x==='constraint_search')return 'Filtered results';if(x.startsWith('builder.'))return 'Build guidance';if(x.startsWith('transport.'))return 'Transport information';if(x.startsWith('ship.'))return 'Ship information';if(x.startsWith('weapon.'))return 'Weapon information';return 'BOM Wiki';}
function wikiCompactTable(data:any){const rows=data?.scenarioTable;if(Array.isArray(rows)&&rows.length){const f=(v:any)=>Number(v).toLocaleString(undefined,{maximumFractionDigits:2});return `**Nearby sale prices**\n${rows.slice(0,4).map((r:any)=>`• ${f(r.salePrice)} → **${f(r.profitPerUnit)}** profit/unit${Number(data?.quantity??1)!==1?` · ${f(r.totalProfit)} total`:''}`).join('\n')}`;}const cmp=data?.comparison;if(Array.isArray(cmp?.entities)&&Array.isArray(cmp?.fields)&&cmp.entities.length>1){const lines=cmp.fields.slice(0,8).map((f:any)=>{const vals=cmp.entities.map((e:any)=>`${e.name}: ${String(e.values?.[f.path]??'—')}`).join(' · ');return `• **${f.label??f.path}** — ${vals}`;});return lines.length?`**Comparison**\n${lines.join('\n')}`:'';}const changes=data?.changes;if(Array.isArray(changes)&&changes.length)return `**Recorded changes**\n${changes.slice(0,8).map((c:any)=>`• **${c.label??c.field}**: ${String(c.old??'—')} → ${String(c.new??'—')}`).join('\n')}`;return '';}
/** The wiki page that best matches a question: a guide or tool for common topics, otherwise a wiki search. */
const WIKI_TOPICS:[RegExp,string][]=[[/\b(port battles?|pbs?)\b/i,'?page=guide/port-battle-rules.html'],[/\btension\b/i,'?page=wiki/pvp-and-reputation.html'],[/\b(special crew|specialists?)\b/i,'?page=guide/special-crew.html'],[/\bboard(ing)?\b/i,'?page=wiki/boarding.html'],[/\b(trade routes?|where to (buy|sell))\b/i,'?page=wiki/trading-and-crafting.html'],[/\bcraft(ing)?\b/i,'?page=tools/crafting-calculator.html'],[/\b(mines?|farms?)\b/i,'?page=category/resources.html'],[/\b(wind|sailing)\b/i,'?page=wiki/sailing-and-wind.html'],[/\b(jericho|long cannons?|which (gun|cannon))\b/i,'?page=guide/cannons-compared.html'],[/\bnew player|getting started|beginner\b/i,'?page=wiki/ships-guns-and-consumables.html']];
export function wikiDeepLink(question:string,answer=''){const q=String(question??'').trim();for(const [re,path] of WIKI_TOPICS)if(re.test(q))return `/dashboard/wiki${path}`;const words=q.replace(/[^\p{L}\p{N}' -]/gu,' ').replace(/\b(what|whats|how|is|are|the|a|an|does|do|of|in|for|to|me|tell|about|which|best|much|many|can|i|my)\b/gi,' ').replace(/\s+/g,' ').trim().slice(0,60);return words?`/dashboard/wiki?q=${encodeURIComponent(words)}`:'/dashboard/wiki';}
function wikiComponents(x:any,question?:string){const body:any[]=[];let budget=3850;const pushText=(text:string)=>{if(budget<=0)return;const clipped=text.length>budget?`${text.slice(0,Math.max(0,budget-1))}…`:text;if(!clipped)return;body.push({type:10,content:clipped});budget-=clipped.length;};pushText(`### ${wikiAnswerTitle(x?.intent)}`);if(question)pushText(`-# ${String(question).slice(0,300)}`);pushText(String(x?.answer??'I could not produce an answer.').slice(0,Math.min(3400,budget)));const sourceNames=[...new Set((Array.isArray(x?.sources)?x.sources:[]).map((source:any)=>String(source?.name??'').trim()).filter(Boolean))];if(sourceNames.length&&x?.confidence==='confirmed'&&budget>30)pushText(`-# Sources: ${sourceNames.slice(0,3).join(' · ')}`);const table=wikiCompactTable(x?.data);if(table&&budget>60){body.push({type:14,divider:true,spacing:1});pushText(table);}if(Array.isArray(x?.suggestions)&&x.suggestions.length&&budget>60){body.push({type:14,divider:true,spacing:1});pushText(`**Useful follow-ups**\n${x.suggestions.slice(0,4).map((v:string)=>`• ${v}`).join('\n')}`);}const actions:any[]=[];if(x?.answerId){actions.push({type:2,style:2,label:'Suggest correction',custom_id:`wiki:correct:${x.answerId}`});actions.push({type:2,style:2,label:'Share',custom_id:`wiki:share:${x.answerId}`});}const dash=(process.env.PUBLIC_DASHBOARD_URL??'').replace(/\/$/,'');if(dash)actions.push({type:2,style:5,label:'Open in Wiki',url:`${dash}${wikiDeepLink(question??'',x?.answer??'')}`});if(actions.length)body.push({type:1,components:actions.slice(0,5)});return [{type:17,accent_color:x?.confidence==='unknown'?0x6B7280:0xD6A83A,components:body}] as any;}
export function wikiCorrectionModal(answerId:string){const input=new TextInputBuilder().setCustomId('suggestion').setLabel('What should the Wiki say instead?').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000).setPlaceholder('Example: The current value is 145, not 150.');const row=new ActionRowBuilder<TextInputBuilder>().addComponents(input);return new ModalBuilder().setCustomId(`wiki:correctmodal:${answerId}`).setTitle('Suggest a Wiki correction').addComponents(row);}
function findWikiAnswerId(message:any){try{const raw=(message.components??[]).map((x:any)=>typeof x?.toJSON==='function'?x.toJSON():x);let found:string|null=null;const walk=(v:any)=>{if(found||v==null)return;if(Array.isArray(v)){for(const x of v)walk(x);return;}if(typeof v!=='object')return;const id=String(v.custom_id??v.customId??'');const m=id.match(/^wiki:(?:correct|share):([0-9a-f-]{20,40})$/i);if(m){found=m[1];return;}for(const x of Object.values(v))walk(x);};walk(raw);return found;}catch{return null;}}
function isCasualWikiAck(text:string){return /^(?:thanks?|thank you|ty|thx|got it|cool|nice|ok(?:ay)?|perfect|awesome)[!. ]*$/i.test(text.trim());}
function looksLikeWikiCorrection(text:string){const q=text.trim();if(q.length<3||isCasualWikiAck(q))return false;if(/\b(?:wrong|incorrect|correction|not right|outdated|old info|update this|wiki is wrong)\b/i.test(q))return true;if(/[?]/.test(q))return false;if(/\b(?:actually|should be|isn't|is not)\b/i.test(q)||/^(?:no|nah|not quite)\b/i.test(q))return true;return /\b(?:is|are|costs?|requires?|needs?|uses?|gives?|has|have|changed to|was changed to|now has|now is)\b/i.test(q)&&/\d|%|gold|wood|iron|ship|cannon|mortar|lantern|crew|rate|range|reload|speed|armor|hold|discount/i.test(q);}
async function wikiConversationSettings(){if(wikiConversationSettingsCache&&wikiConversationSettingsCache.expires>Date.now())return wikiConversationSettingsCache;try{const row=await oneOrNone<any>(`SELECT passive_qa_enabled,passive_qa_channel_ids,passive_reply_cooldown_seconds FROM wiki_settings WHERE guild_id=$1`,[guildId]);let ids:any=row?.passive_qa_channel_ids??[];if(typeof ids==='string')try{ids=JSON.parse(ids);}catch{ids=[];}wikiConversationSettingsCache={expires:Date.now()+15_000,enabled:Boolean(row?.passive_qa_enabled),channels:Array.isArray(ids)?ids.map(String):[],cooldown:Math.max(5,Number(row?.passive_reply_cooldown_seconds??20))};return wikiConversationSettingsCache;}catch{return {expires:Date.now()+5_000,enabled:false,channels:[] as string[],cooldown:20};}}
function wikiQuestionCandidate(text:string){const q=text.trim();return q.length>=4&&q.length<=1800&&(/[?]/.test(q)||/^(?:who|what|when|where|why|how|which|can|does|do|did|is|are|should|show|list|compare|calculate|tell me)\b/i.test(q));}
async function queueWikiCorrection(message:any,answerId:string,suggestion:string,surface='discord-reply'){const x=await wikiApi('/feedback',String(message.author.id),{method:'POST',body:JSON.stringify({answerId,suggestion,surface,sourceMessageId:String(message.id),sourceChannelId:String(message.channelId)})});await message.reply({content:x?.message??'Thanks — I queued that correction for moderator review. The Wiki has not changed yet.',allowedMentions:{repliedUser:false,parse:[]}});}
/** A @no explanation is feedback about intent, not a brand-new game topic.
 * Discord role mentions arrive as <@&id>; the plain @no form also works.
 * Try a revised, source-backed lookup before demanding a message link. */
function wikiNoExplanation(raw:string,message:any){const id=raw.match(/<@&(\d{15,22})>/)?.[1];return correctionStatement(raw,id?message.guild?.roles?.cache?.get(id)?.name:undefined);}
let askChannelCache:{until:number;channel:string|null}|null=null;
registerConversationMatcher('wiki',250,async message=>{
 if(message.guildId!==guildId)return false;
 const raw=String(message.content??'').trim(),botId=client.user?.id??'';
 const mention=Boolean(botId&&(message.mentions?.users?.has?.(botId)||raw.includes(`<@${botId}>`)||raw.includes(`<@!${botId}>`)));
 if(wikiNoExplanation(raw,message))return true;
 if(!askChannelCache||askChannelCache.until<Date.now()){const c=await oneOrNone<any>('SELECT ask_enabled,ask_channel_id FROM community_settings WHERE guild_id=$1',[guildId]);askChannelCache={until:Date.now()+15000,channel:c?.ask_enabled?c.ask_channel_id:null};}
 if(askChannelCache.channel===message.channelId)return false;
 if(mention&&/\b(?:custom roles?|guild rules?|server rules?|trade rules?|trade access|apply to bom|join bom|request a role)\b/i.test(raw))return false;
 if(mention&&(banterShouldDeferToWiki(raw,botId)||!await banterOwnsMention(message)))return true;
 // A question about something the wiki covers goes to the wiki, however it's typed ("ansn armour?").
 if(mention&&wikiQuestionish(raw)&&await wikiTopic(raw,String(message.author?.id??'')))return true;
 if(mention)return false;
 const s=await wikiConversationSettings();return s.enabled&&s.channels.includes(String(message.channelId))&&wikiQuestionCandidate(raw);
});
export async function maybeWikiConversationReply(message:any){
 if(message.author?.bot||message.guildId!==guildId||await conversationOwner(message)!=='wiki')return;
 const raw=String(message.content??'').trim();if(!raw)return;
 let answerId:string|null=null;
 if(message.reference?.messageId){
   const referenced=message.channel?.messages?.cache?.get?.(message.reference.messageId)??await message.channel?.messages?.fetch?.(message.reference.messageId).catch(()=>null);
   if(referenced?.author?.id===client.user?.id)answerId=findWikiAnswerId(referenced);
 }
 const noExplanation=wikiNoExplanation(raw,message);
 if(noExplanation){
   try{
     if(factualCorrection(noExplanation)){
       const payload={statement:noExplanation,answerId,askAnswerMessageId:message.reference?.messageId,sourceMessageId:message.id,sourceChannelId:message.channelId};
       let x:any;try{x=await wikiApi('/teach',message.author.id,{method:'POST',body:JSON.stringify(payload)});}catch(e:any){if(e.status!==403)throw e;x=await wikiApi('/feedback',message.author.id,{method:'POST',body:JSON.stringify({...payload,suggestion:noExplanation,surface:'discord-no-correction'})});}
       const label=x.patch?`${String(x.patch.entityKey).replace(/^\w+:/,'').replaceAll('_',' ')} · ${x.patch.fieldPath} = ${JSON.stringify(x.patch.value)}`:'';
       const sent=await message.reply({content:x.status==='applied'?`Updated the Wiki: **${label}**. Future answers will use this correction.`:x.message,allowedMentions:{parse:[],repliedUser:false}});await rememberConversationReply(sent.id,'wiki');return;
     }
     // Intent feedback retries lookup without changing facts.
     const corrected=await wikiApi('/ask',String(message.author.id),{method:'POST',headers:{'x-bom-context-scope':`discord:${message.channelId}`},body:JSON.stringify({question:noExplanation,surface:'discord-clarification'})});
     if(corrected?.confidence==='confirmed'){
       await message.reply({flags:MessageFlags.IsComponentsV2|MessageFlags.SuppressNotifications,components:wikiComponents(corrected,noExplanation),allowedMentions:{repliedUser:false,parse:[]}});
       return;
     }
     if(answerId){await queueWikiCorrection(message,answerId,noExplanation,'discord-intent-feedback');return;}
     await message.reply({content:'I understand that you are clarifying the question, not supplying a new fact. Please reply directly to the specific Wiki answer or name the ship and statistic you want.',allowedMentions:{repliedUser:false,parse:[]}});
   }catch(e){console.warn('[wiki] clarification lookup failed',e);await message.reply({content:'I could not check that clarification just now. Please try again.',allowedMentions:{repliedUser:false,parse:[]}}).catch(()=>{});}
   return;
 }
 if(answerId&&looksLikeWikiCorrection(raw)){
   try{await queueWikiCorrection(message,answerId,raw);return;}catch(e){console.warn('[wiki] reply correction queue failed',e);return;}
 }
 if(answerId&&isCasualWikiAck(raw))return;
 const botId=client.user?.id??'';
 const mentioned=Boolean(botId&&(message.mentions?.users?.has?.(botId)||new RegExp(`<@!?${botId}>`).test(raw)));
 const replyFollowup=Boolean(answerId);
 let settings={enabled:false,channels:[] as string[],cooldown:20},proactive=false;
 if(!mentioned&&!replyFollowup){settings=await wikiConversationSettings();proactive=settings.enabled&&settings.channels.includes(String(message.channelId));}
 if(!mentioned&&!replyFollowup&&!proactive)return;
 if(!mentioned&&!replyFollowup&&!wikiQuestionCandidate(raw))return;
 const channel:any=message.channel;if(!mentioned&&!replyFollowup&&channel?.isVoiceBased?.())return;
 let q=raw;if(mentioned&&botId)q=q.replace(new RegExp(`<@!?${botId}>`,'g'),'').trim();if(!q)return;
 const key=String(message.channelId),last=wikiPassiveCooldown.get(key)??0;
 if(proactive&&!mentioned&&!replyFollowup&&Date.now()-last<settings.cooldown*1000)return;
 if(proactive&&!mentioned&&!replyFollowup)wikiPassiveCooldown.set(key,Date.now());
 try{
   const x=await wikiApi('/ask',String(message.author.id),{method:'POST',headers:{'x-bom-context-scope':`discord:${message.channelId}`},body:JSON.stringify({question:q,surface:mentioned?'discord-mention':replyFollowup?'discord-reply':'discord-passive'})});
   if(proactive&&!mentioned&&!replyFollowup&&x?.confidence!=='confirmed')return;
   wikiPassiveCooldown.set(key,Date.now());
   const sent=await message.reply({flags:MessageFlags.IsComponentsV2|MessageFlags.SuppressNotifications,components:wikiComponents(x,q),allowedMentions:{repliedUser:false,parse:[]}});await rememberConversationReply(sent.id,'wiki').catch(()=>{});
 }catch(e){
   if(mentioned||replyFollowup)await message.reply({content:'I could not reach the Wiki just now. Please try again in a moment.',allowedMentions:{repliedUser:false,parse:[]}}).catch(()=>{});
   else console.warn('[wiki] passive answer failed',e);
 }
}
export async function handleWiki(interaction:any){
  const sub=interaction.options.getSubcommand();
  if(sub==="teach"){
    if(!hasDashboardAdmin(interaction))return void await ephem(interaction,simpleEphemeral("Permission denied","Only Wiki editors can publish direct corrections. Members can suggest corrections from Wiki answers."));
    const correction=interaction.options.getString("correction",true);await deferInteractionReply(interaction,{flags:MessageFlags.Ephemeral});
    try{const x=await wikiApi("/teach",interaction.user.id,{method:"POST",body:JSON.stringify({statement:correction})});const msg=x.status==="applied"?`Wiki correction published for **${String(x.patch.entityKey).replace(/^\w+:/,'').replaceAll('_',' ')}**. Future answers will use the confirmed value.`:x.message;return void await editInteractionReply(interaction,{content:msg,allowedMentions:{parse:[]}});}catch(err:any){console.warn('[wiki] correction publish failed',err);return void await editInteractionReply(interaction,{content:`I couldn't publish that Wiki correction just now. Please try again, or review it from Wiki Studio.`,allowedMentions:{parse:[]}});}
  }
  await deferInteractionReply(interaction,{flags:sub==="ask"?MessageFlags.IsComponentsV2:sub==="search"?MessageFlags.Ephemeral:undefined});
  try{
    if(sub==="ask"){const q=interaction.options.getString("question",true);const x=await wikiApi("/ask",interaction.user.id,{method:"POST",headers:{"x-bom-context-scope":`discord:${interaction.channelId}`},body:JSON.stringify({question:q,surface:"discord-slash"})});return void await editInteractionReply(interaction,{components:wikiComponents(x,q),allowedMentions:{parse:[]}});}
    if(sub==="search"){const q=interaction.options.getString("query",true);const x=await wikiApi(`/search?q=${encodeURIComponent(q)}`,interaction.user.id);const lines=(x.results??[]).slice(0,20).map((r:any)=>`• **${r.name}** — ${String(r.kind).replaceAll("_"," ")}`);return void await editInteractionReply(interaction,{content:lines.length?lines.join("\n"):"No matching Wiki entries found.",allowedMentions:{parse:[]}});}
  }catch(err:any){return void await editInteractionReply(interaction,{content:`Wiki request failed: ${String(err?.message??err).slice(0,1700)}`,allowedMentions:{parse:[]}});}
}
