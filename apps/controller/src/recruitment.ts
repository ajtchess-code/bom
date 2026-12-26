/** Applications to join BOM: the form, the private channel, vouches, the interview room and the decision. */
import {sendBotDm} from './dmDelivery.js';
import {sweepRecruitmentCompletion} from './recruitmentCompletion.js';
import {randomUUID} from 'node:crypto';
import {
  ActionRowBuilder,ButtonBuilder,ButtonStyle,ChannelType,MessageFlags,ModalBuilder,
  PermissionFlagsBits as P,SlashCommandBuilder,TextInputBuilder,TextInputStyle
} from 'discord.js';
import {db,many,oneOrNone,finishApplication} from '@bom/db';
import {refreshWelcomePanel} from './membership.js';
import {OPEN,VOUCH_ROLE,answerPanels,applicantPanel,notice,recruiterPanel,vouchPanel} from './recruitmentPanels.js';
import {asLang,fromLocale,words,type Lang} from './recruitmentText.js';
import {replaceWithTranslation,translated} from './recruitmentTranslate.js';

const guildId=process.env.DISCORD_GUILD_ID??'';
/** Vouches go to the Admiralty chat. */
const VOUCH_CHANNEL=process.env.VOUCH_CHANNEL_ID||'1535491287271346317';
const hidden=MessageFlags.Ephemeral as const;
let latestClient:any=null,sweepRunning=false,lastRecruitmentEnabled:boolean|undefined;

export const recruitmentCommands=[
  new SlashCommandBuilder().setName('apply').setDescription('Apply to join Band of Misfits'),
  new SlashCommandBuilder().setName('application').setDescription('Find your BOM application'),
  new SlashCommandBuilder().setName('recruitment-tools').setDescription('Bring the recruiter controls to the bottom of this application')
];

function json<T=any>(v:any,fallback:T):T{try{return typeof v==='string'?JSON.parse(v):v??fallback;}catch{return fallback;}}
function safeName(v:string){return v.normalize('NFKD').replace(/[^a-zA-Z0-9 -]/g,'').trim().replace(/\s+/g,'-').toLowerCase().slice(0,60)||'applicant';}
async function settings(){await db.query(`INSERT INTO recruitment_settings(guild_id) VALUES($1) ON CONFLICT DO NOTHING`,[guildId]);return oneOrNone<any>(`SELECT * FROM recruitment_settings WHERE guild_id=$1`,[guildId]);}
function recruiterIds(s:any){
  return [...new Set(json<string[]>(s?.recruiter_role_ids,[]).map(id=>String(id).trim().replace(/^<@&(\d+)>$/,'$1')).filter(id=>id&&id!==guildId))];
}
const recruiterRoles=(guild:any,s:any):any[]=>recruiterIds(s).map(id=>guild.roles.cache.get(id)).filter(Boolean);
function recruiter(member:any,s:any){
  if(!member)return false;
  if(member.permissions?.has?.(P.ManageGuild))return true;
  const ids=new Set(recruiterIds(s));
  return member.roles?.cache?.some?.((r:any)=>ids.has(String(r.id)))??false;
}
async function pingRecruiters(ch:any,roles:any[],reason:string){
  const ids=roles.map(r=>String(r.id));
  if(!ids.length){console.warn('[recruitment] No recruiter roles found for ticket',ch.id);return null;}
  // Keep the actual mention in ordinary message content, independent of panel rendering.
  const blocked=roles.some(r=>r.mentionable===false)&&ch.permissionsFor?.(ch.guild?.members.me)?.has(P.MentionEveryone)===false;
  if(blocked)console.warn('[recruitment] Restricted recruiter role needs Mention Everyone permission in ticket',ch.id);
  const content=ids.map(id=>`<@&${id}>`).join(' ')+' · '+reason;
  await ch.send({content,allowedMentions:{parse:[],roles:ids}});
  return blocked?'silent' as const:'pinged' as const;
}

// A captain may have clicked the English application button by mistake.
// Remember a clear language signal for replies without changing the form language.
function replyLanguage(app:any):Lang{
  return asLang(app.language)==='en'?asLang(app.screening?.translationLanguage):asLang(app.language);
}
// The alphabet does not tell these apart. Words that are also places or time zones in English (Las, EST) are left out. One word is not enough: people write "gracias" or "danke" in English too.
const HINTS:[Lang,RegExp][]=[
  ['es',/(?<!\p{L})(?:hola|gracias|quiero|tengo|soy|español|buenas|puedo|necesito|porque|unirme|jugar|juego|para|pero|muy|una|que|horas)(?!\p{L})/giu],
  ['fr',/(?<!\p{L})(?:bonjour|merci|souhaite|français|rejoindre|pourquoi|je|suis|vous|nous|avec|une|pour|mais|joue|jouer|heures)(?!\p{L})/giu],
  ['de',/(?<!\p{L})(?:hallo|danke|möchte|deutsch|beitreten|warum|ich|bin|und|nicht|mit|eine|der|das|ist|für|aber|spiele|spielen|stunden)(?!\p{L})/giu],
];
export function wordsOf(text:string):Lang|null{
  const found=HINTS.map(([lang,re])=>({lang,n:new Set((text.match(re)??[]).map(w=>w.toLowerCase())).size+(lang==='es'&&/[¿¡]/.test(text)?1:0)})).sort((a,b)=>b.n-a.n);
  return found[0]!.n>=2&&found[0]!.n>found[1]!.n?found[0]!.lang:null;
}
async function learnLanguage(app:any,text:string){
  if(replyLanguage(app)!=='en')return;
  const clean=text.replace(/https?:\/\/\S+|<[^>]+>|`[^`]*`/gu,' ');
  const lang=/\p{Script=Hangul}{2}/u.test(clean)?'ko':/\p{Script=Cyrillic}{3}/u.test(clean)?'ru':
    /\p{Script=Han}{2}/u.test(clean)?'zh':wordsOf(clean);
  if(!lang)return;
  const row=await oneOrNone<any>(`UPDATE recruitment_applications SET screening=COALESCE(screening,'{}'::jsonb)||jsonb_build_object('translationLanguage',$2::text)
    WHERE id=$1 AND language='en' AND status='RECRUITER_REVIEW' AND screening->>'translationLanguage' IS NULL RETURNING screening`,[app.id,lang]);
  if(row)app.screening=row.screening;
}
const byId=(id:string)=>/^[0-9a-f-]{36}$/i.test(id)?oneOrNone<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND id=$2`,[guildId,id]):Promise.resolve(null);
const active=(userId:string)=>oneOrNone<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND user_id=$2 AND status IN ('DRAFT','RECRUITER_REVIEW') ORDER BY created_at DESC LIMIT 1`,[guildId,userId]);
const inChannel=(channelId:string)=>oneOrNone<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND ticket_channel_id=$2 AND status='RECRUITER_REVIEW' LIMIT 1`,[guildId,channelId]);
async function event(appId:string,type:string,actorId:string|null,visibility:'INTERNAL'|'APPLICANT',message:string|null,metadata:any={}){await db.query(`INSERT INTO recruitment_application_events(application_id,event_type,actor_id,visibility,message,metadata) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[appId,type,actorId,visibility,message,JSON.stringify(metadata)]);}
const canned=()=>many<any>(`SELECT id,name,category FROM recruitment_canned_responses WHERE guild_id=$1 AND enabled=TRUE ORDER BY category,sort_order,name LIMIT 75`,[guildId]);
async function channelOf(app:any){const guild=latestClient?.guilds.cache.get(guildId);if(!guild||!app?.ticket_channel_id)return null;const ch=await guild.channels.fetch(String(app.ticket_channel_id)).catch(()=>null);return ch?.isTextBased()?ch:null;}

/** Shows both panels as they should be now. A panel that is missing, or `move`, is posted at the bottom. */
async function showPanels(app:any,ch:any,move=false){
  for(const [column,body] of [['applicant_message_id',applicantPanel(app)],['status_message_id',recruiterPanel(app,OPEN.includes(app.status)?await canned():[])]] as const){
    const old=app[column]?await ch.messages.fetch(String(app[column])).catch((e:any)=>{if(Number(e.code)===10008)return null;throw e;}):null;
    if(old&&!(move&&column==='status_message_id')){
      // Panels from before Components V2 cannot be changed into it.
      if(await old.edit(body).then(()=>true,(e:any)=>{if(old.flags?.has?.(MessageFlags.IsComponentsV2))throw e;return false;}))continue;
    }
    const made=await ch.send(body);await db.query(`UPDATE recruitment_applications SET ${column}=$2 WHERE id=$1`,[app.id,made.id]);
    if(old)await old.delete().catch(()=>{});
  }
}
async function refresh(id:string){const app=await byId(id),ch=await channelOf(app);if(ch)await showPanels(app,ch).catch(e=>console.warn('[recruitment] panels not refreshed',e.message??e));return app;}
async function claim(app:any,userId:string){
  const r=await db.query(`UPDATE recruitment_applications SET assigned_recruiter_id=$3,first_recruiter_response_at=COALESCE(first_recruiter_response_at,NOW()) WHERE guild_id=$1 AND id=$2 AND assigned_recruiter_id IS NULL RETURNING id`,[guildId,app.id,userId]);
  await db.query(`UPDATE recruitment_applications SET last_recruiter_activity_at=NOW(),updated_at=NOW() WHERE id=$1`,[app.id]);
  if(r.rows[0]){await event(app.id,'recruiter.claimed',userId,'APPLICANT',`<@${userId}> is handling your application.`,{recruiterId:userId});await refresh(app.id);}
}

// --- the form ----------------------------------------------------------------
function form(id:string,title:string,fields:[id:string,label:string,required:boolean,long:boolean,max:number,value?:string][]){
  const modal=new ModalBuilder().setCustomId(id).setTitle(title.slice(0,45));
  for(const [key,label,required,long,max,value] of fields){const input=new TextInputBuilder().setCustomId(key).setLabel(label.slice(0,45)).setStyle(long?TextInputStyle.Paragraph:TextInputStyle.Short).setRequired(required).setMaxLength(max);if(value)input.setValue(value.slice(0,max));modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));}
  return modal;
}
const partOne=(lang:Lang)=>{const w=words(lang);return form(`recruitment:part1:${lang}`,w.part1,[['captain',w.captain,true,false,80],['rank',w.rank,false,false,3],['timezone',w.timezone,true,false,100],['why',w.why,true,true,1000],['guilds',w.guilds,false,true,1000]]);};
const partTwo=(app:any)=>{const w=words(app.language);return form(`recruitment:part2:${app.id}`,w.part2,[['pb',w.pb,true,true,1000],['activity',w.activity,true,true,800],['extra',w.extra,false,true,1000]]);};
const draftButtons=(app:any)=>{const w=words(app.language);return [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`recruitment:continue:${app.id}`).setLabel(w.go).setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId(`recruitment:cancel:${app.id}`).setLabel(w.cancel).setStyle(ButtonStyle.Secondary))];};

async function startApply(interaction:any,lang:Lang){
  const s=await settings();let w=words(lang);if(!s?.enabled)return void await interaction.reply({content:w.closed,flags:hidden});
  const current=await active(interaction.user.id);
  if(current?.status==='DRAFT'){
    // The button they pressed last decides the language.
    if(current.language!==lang){await db.query(`UPDATE recruitment_applications SET language=$2 WHERE id=$1 AND status='DRAFT'`,[current.id,lang]);current.language=lang;}
    return void await interaction.reply({content:w.haveDraft,components:draftButtons(current),flags:hidden});
  }
  if(current){
    w=words(current.language);await interaction.deferReply({flags:hidden});
    const r=await api(interaction,current.id,'repair-ticket',{}).catch(e=>{console.warn('[recruitment] ticket not opened',e.message??e);return null;});
    if(r)await refresh(current.id);
    return void await interaction.editReply({content:r?w.open(`<#${r.channelId}>`):w.openLost});
  }
  const last=await oneOrNone<any>(`SELECT cooldown_until FROM recruitment_applications WHERE guild_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 1`,[guildId,interaction.user.id]),until=last?.cooldown_until?new Date(last.cooldown_until).getTime():0;
  if(until>Date.now())return void await interaction.reply({content:w.wait(`<t:${Math.floor(until/1000)}:F>`),flags:hidden});
  await interaction.showModal(partOne(lang));
}
async function submitPartOne(interaction:any,lang:Lang){
  const w=words(lang),get=(k:string)=>interaction.fields.getTextInputValue(k).trim(),current=await active(interaction.user.id);
  if(current)return void await interaction.reply({content:current.status==='DRAFT'?w.haveDraft:w.open(`<#${current.ticket_channel_id}>`),components:current.status==='DRAFT'?draftButtons(current):[],flags:hidden});
  const rank=get('rank');if(rank&&(!/^\d+$/.test(rank)||Number(rank)<15||Number(rank)>30))return void await interaction.reply({content:w.rankWrong,flags:hidden});
  const id=randomUUID(),before=Number((await oneOrNone<any>(`SELECT count(*)::int AS count FROM recruitment_applications WHERE guild_id=$1 AND user_id=$2`,[guildId,interaction.user.id]))?.count??0);
  await db.query(`INSERT INTO recruitment_applications(id,guild_id,user_id,captain_name,game_rank,timezone,why_bom,previous_guilds,screening,language) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,[id,guildId,interaction.user.id,get('captain'),rank?Number(rank):null,get('timezone'),get('why'),get('guilds')||null,JSON.stringify({previousApplicationCount:before,discordAccountCreatedAt:interaction.user.createdAt?.toISOString?.()??null}),lang]);
  await interaction.reply({content:w.saved,components:draftButtons({id,language:lang}),flags:hidden});
}
const answersOf=(app:any)=>[{label:'Why BOM?',value:app.why_bom},{label:'Port Battle and PvP experience',value:app.pb_experience},{label:'Earlier guilds',value:app.previous_guilds},{label:'Expected activity',value:app.activity_expectation},{label:'Anything else',value:app.extra}].filter(a=>a.value).map(a=>({...a,value:String(a.value)}));

async function submitPartTwo(interaction:any,id:string){
  const s=await settings(),row=await byId(id),w=words(row?.language),get=(k:string)=>interaction.fields.getTextInputValue(k).trim(),guild=interaction.guild;
  if(!row||String(row.user_id)!==String(interaction.user.id)||row.status!=='DRAFT')return void await interaction.reply({content:w.gone,flags:hidden});
  await interaction.deferReply({flags:hidden});
  const category=s?.ticket_category_id?await guild.channels.fetch(String(s.ticket_category_id)).catch(()=>null):null;
  if(category?.type!==ChannelType.GuildCategory)return void await interaction.editReply({content:w.setup});
  if(recruiterIds(s).some(id=>!guild.roles.cache.has(id)))await guild.roles.fetch?.().catch(()=>{});
  const roles=recruiterRoles(guild,s),talk=[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.AttachFiles];
  const botExtras=[P.ManageWebhooks,P.MentionEveryone].filter(bit=>guild.members.me.permissions?.has(bit));
  const overwrites:any[]=[{id:guild.roles.everyone.id,deny:[P.ViewChannel]},{id:interaction.user.id,allow:talk},{id:guild.members.me.id,allow:[...talk,P.ManageChannels,P.ManageMessages,...botExtras]},...roles.map(r=>({id:r.id,allow:talk}))];
  // Members who can vouch may read, and nothing else.
  if(guild.roles.cache.has(VOUCH_ROLE)&&!roles.some(r=>r.id===VOUCH_ROLE))overwrites.push({id:VOUCH_ROLE,allow:[P.ViewChannel,P.ReadMessageHistory],deny:[P.SendMessages,P.SendMessagesInThreads,P.CreatePublicThreads,P.CreatePrivateThreads,P.AddReactions]});
  const ch=await guild.channels.create({name:`app-${safeName(row.captain_name)}`,type:ChannelType.GuildText,parent:category.id,permissionOverwrites:overwrites,reason:`BOM application from ${interaction.user.tag}`});
  try{
    const done=await db.query(`UPDATE recruitment_applications SET pb_experience=$2,activity_expectation=$3,extra=$4,status='RECRUITER_REVIEW',waiting_on=$5,ticket_channel_id=$6,submitted_at=NOW(),last_applicant_activity_at=NOW(),updated_at=NOW() WHERE id=$1 AND status='DRAFT'`,[id,get('pb'),get('activity'),get('extra')||null,s.screenshot_required?'APPLICANT':'RECRUITER',ch.id]);
    if(!done.rowCount)throw new Error('This application was already sent');
  }catch(e){await ch.delete('The application was not saved').catch(()=>{});throw e;}
  // No translation, screenshot, or panel failure should hold up the first notification.
  const notified=await pingRecruiters(ch,roles,s.screenshot_required?'New application. Waiting for the hours screenshot.':'A new application is ready for you.')
    .catch(e=>{console.warn('[recruitment] Recruiter ping failed',ch.id,e.code);return null;})==='pinged';
  await event(id,'application.submitted',interaction.user.id,'APPLICANT','Application submitted.',{ticketChannelId:ch.id,screenshotRequired:Boolean(s.screenshot_required),language:row.language,notified});
  await interaction.editReply({content:w.sent(`${ch}`)}).catch((e:any)=>console.warn('[recruitment] Could not confirm submission',ch.id,e.code));
  if(s.screenshot_required)await ch.send(notice(`${interaction.user} · ${w.hours}`,{parse:[],users:[interaction.user.id]}));
  const app=await byId(id),answers=[];
  await learnLanguage(app,answersOf(app).map(a=>a.value).join(' '));
  const lang=replyLanguage(app);
  for(const a of answersOf(app)){const english=lang==='en'?a.value:await translated(a.value,'en',lang);answers.push({label:english===null?`${a.label} (not translated)`:a.label,value:english??a.value});}
  const play=lang==='en'?app.timezone:await translated(String(app.timezone),'en',lang)??app.timezone;
  for(const body of answerPanels({...app,timezone:play},answers))await ch.send(body);
  await showPanels(await byId(id),ch);
  const role=s.applicant_role_id?guild.roles.cache.get(String(s.applicant_role_id)):null;if(role?.editable)await interaction.member.roles.add(role,'BOM application submitted').catch(()=>{});
}

// --- recruiters --------------------------------------------------------------
async function staffApplication(interaction:any,id:string){
  const s=await settings(),app=await byId(id);
  if(!app)throw Error('This application is no longer tracked. You can delete the channel by hand.');
  if(!recruiter(interaction.member,s))throw Error('Only recruiters can do this.');
  if(!OPEN.includes(app.status)||String(app.ticket_channel_id)!==String(interaction.channelId))throw Error('This application is already finished.');
  return app;
}
async function api(interaction:any,id:string,action:string,body:any){
  const base=(process.env.INTERNAL_API_URL??'http://127.0.0.1:4100').replace(/\/$/,'');
  const r=await fetch(`${base}/v1/recruitment/applications/${id}/${action}`,{method:'POST',headers:{'x-internal-token':process.env.INTERNAL_API_TOKEN??'','x-discord-user-id':interaction.user.id,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  const data:any=await r.json();if(!r.ok)throw Error(data.message??data.error??'The application could not be changed.');return data;
}
async function interviewRoom(interaction:any,app:any){
  await interaction.deferReply({flags:hidden});
  const s=await settings(),guild=interaction.guild,w=words(app.language);
  const open=await oneOrNone<any>(`SELECT voice_channel_id FROM recruitment_interviews WHERE application_id=$1 AND status='ACTIVE' AND voice_channel_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`,[app.id]);
  if(open&&await guild.channels.fetch(String(open.voice_channel_id)).catch(()=>null))return void await interaction.editReply({content:`There already is one: <#${open.voice_channel_id}>`});
  const parent=s.interview_voice_category_id??s.ticket_category_id,speak=[P.ViewChannel,P.Connect,P.Speak];
  const room=await guild.channels.create({name:`Interview ${String(app.captain_name??'Applicant').slice(0,40)}`,type:ChannelType.GuildVoice,...(parent?{parent:String(parent)}:{}),reason:`BOM interview, opened by ${interaction.user.tag}`,permissionOverwrites:[{id:guild.roles.everyone.id,deny:[P.ViewChannel,P.Connect]},{id:String(app.user_id),allow:speak},{id:guild.members.me.id,allow:[P.ViewChannel,P.Connect,P.ManageChannels]},...recruiterRoles(guild,s).map(r=>({id:r.id,allow:speak}))]});
  try{await db.query(`INSERT INTO recruitment_interviews(id,application_id,scheduled_at,duration_minutes,voice_channel_id,status,created_by) VALUES($1,$2,NOW(),60,$3,'ACTIVE',$4)`,[randomUUID(),app.id,room.id,interaction.user.id]);}
  catch(e){await room.delete('The interview was not saved').catch(()=>{});throw e;}
  await claim(app,interaction.user.id);
  await interaction.channel.send(notice(`<@${app.user_id}> · ${w.voice(`${room}`)}`,{parse:[],users:[String(app.user_id)]}));
  await interaction.editReply({content:`${room} is ready. It is deleted once it has been empty for ten minutes, or after two hours.`});
}
const DEFAULT:Record<string,string>={accept:'Welcome to BOM!',accept2:'Welcome to BoM 2!',decline:'Thanks for applying. We won\'t be moving forward this time.',close:'Application closed.'};
async function press(interaction:any,id:string,action:string){
  const app=await staffApplication(interaction,id);
  if(action==='voice')return interviewRoom(interaction,app);
  if(!DEFAULT[action])throw Error('This button is no longer in use.');
  const title:Record<string,string>={accept:'Accept into BOM',accept2:'Accept into BoM 2',decline:'Decline',close:'Close Ticket'};
  await interaction.showModal(form(`recruitment:decide:${id}:${action}`,title[action]!,[['body','Message to the applicant (optional)',false,true,1500]]));
}
async function decide(interaction:any,id:string,action:string){
  await staffApplication(interaction,id);await interaction.deferReply({flags:hidden});
  await api(interaction,id,'decision',{decision:action.startsWith('accept')?'ACCEPT':action==='decline'?'DECLINE':'CLOSE',targetGuild:action==='accept2'?'BoM':'BOM',reason:interaction.fields.getTextInputValue('body').trim()||DEFAULT[action]});
  await refresh(id);await interaction.editReply({content:'Done. The applicant is told, and this channel is deleted after a short wait.'});
}
async function chooseResponse(interaction:any,id:string,responseId:string){
  await staffApplication(interaction,id);
  const r=await oneOrNone<any>(`SELECT id,name,body FROM recruitment_canned_responses WHERE guild_id=$1 AND id=$2 AND enabled=TRUE`,[guildId,responseId]);if(!r)throw Error('This response was removed.');
  await interaction.showModal(form(`recruitment:send:${id}`,String(r.name),[['body','Message to the applicant',true,true,1800,String(r.body)]]));
}
async function sendResponse(interaction:any,id:string){
  const app=await staffApplication(interaction,id),w=words(app.language),lang=replyLanguage(app);await interaction.deferReply({flags:hidden});
  const body=interaction.fields.getTextInputValue('body').trim(),shown=lang==='en'?body:await translated(body,lang,'en');
  await interaction.channel.send(notice(`-# ${w.from(`${interaction.user}`)}\n${shown??body}`));
  await event(id,'recruiter.response',interaction.user.id,'APPLICANT',body);await claim(app,interaction.user.id);
  // Drawing the panel again clears the choice in the dropdown.
  await refresh(id);await interaction.editReply({content:shown===null?'Sent in English, because translation is not available right now.':'Sent.'});
}
async function showOriginal(interaction:any,id:string){
  const app=await staffApplication(interaction,id),[first,...rest]=answerPanels(app,answersOf(app));
  await interaction.reply({...first!,flags:first!.flags|hidden});for(const p of rest)await interaction.followUp({...p,flags:p.flags|hidden});
}

// --- vouches -----------------------------------------------------------------
async function canVouch(interaction:any,id:string){
  const app=await byId(id);if(!app||!OPEN.includes(app.status))throw Error('This application is already finished.');
  if(String(app.user_id)===String(interaction.user.id))throw Error('You cannot vouch for yourself.');
  if(!interaction.member.roles.cache.has(VOUCH_ROLE)&&!recruiter(interaction.member,await settings()))throw Error('Your role cannot vouch.');
  return app;
}
async function openVouch(interaction:any,id:string,side:string){
  const app=await canVouch(interaction,id),old=await oneOrNone<any>(`SELECT note FROM recruitment_applicant_feedback WHERE application_id=$1 AND author_id=$2`,[id,interaction.user.id]);
  await interaction.showModal(form(`recruitment:vouched:${id}:${side}`,`Vouch ${side==='for'?'for':'against'} ${app.captain_name}`,[['note',side==='for'?'Why should they join?':'Why should they not join?',true,true,1500,old?.note??undefined]]));
}
async function saveVouch(interaction:any,id:string,side:string){
  const app=await canVouch(interaction,id),support=side==='for',note=interaction.fields.getTextInputValue('note').trim();await interaction.deferReply({flags:hidden});
  const old=await oneOrNone<any>(`SELECT message_id FROM recruitment_applicant_feedback WHERE application_id=$1 AND author_id=$2`,[id,interaction.user.id]);
  const channel=await interaction.guild.channels.fetch(VOUCH_CHANNEL),roles=recruiterRoles(interaction.guild,await settings()).map(r=>String(r.id));
  const body=vouchPanel(app,interaction.user.id,support,note,roles,`https://discord.com/channels/${guildId}/${app.ticket_channel_id}`);
  // Someone who changes their mind changes their vouch, without another ping.
  const earlier=old?.message_id?await channel.messages.fetch(String(old.message_id)).catch(()=>null):null;
  const message=earlier?await earlier.edit({...body,allowedMentions:{parse:[]}}):await channel.send(body);
  await db.query(`INSERT INTO recruitment_applicant_feedback(id,application_id,author_id,kind,note,message_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(application_id,author_id) DO UPDATE SET kind=EXCLUDED.kind,note=EXCLUDED.note,message_id=EXCLUDED.message_id,created_at=NOW()`,[randomUUID(),id,interaction.user.id,support?'RECOMMEND':'CONCERN',note,message.id]);
  await event(id,'community.feedback',interaction.user.id,'INTERNAL',note,{kind:support?'RECOMMEND':'CONCERN'});
  await interaction.editReply({content:earlier?'Your vouch was changed.':'Thank you. The recruiters have your vouch.'});
}

// --- the applicant -----------------------------------------------------------
async function withdraw(interaction:any,id:string){
  const app=await byId(id),w=words(app?.language);
  if(!app||!OPEN.includes(app.status))return void await interaction.reply({content:w.gone,flags:hidden});
  if(String(app.user_id)!==String(interaction.user.id))return void await interaction.reply({content:words('en').notYours,flags:hidden});
  await interaction.deferReply({flags:hidden});await finishApplication({guildId,id,actorId:interaction.user.id,status:'WITHDRAWN',reason:'Application withdrawn by applicant.'});
  await refresh(id);await interaction.editReply({content:w.withdrawn});
}
const isImage=(a:any)=>String(a?.contentType??'').toLowerCase().startsWith('image/')||/\.(png|jpe?g|webp|gif)$/i.test(String(a?.name??''));
async function onMessage(message:any){
  if(message.guildId!==guildId||message.author?.bot||message.webhookId||message.system)return;
  const app=await inChannel(String(message.channelId));if(!app)return;
  const s=await settings(),applicant=String(message.author.id)===String(app.user_id);
  if(!applicant&&!recruiter(message.member,s))return;
  if(applicant)await learnLanguage(app,String(message.content??''));
  const lang=replyLanguage(app);
  // The applicant's words reach recruiters in English, and theirs reach the applicant in the chosen language.
  const target=applicant?'en':lang;
  const copy=lang==='en'||!message.content?.trim()?null:await replaceWithTranslation(
    message,target,(original,made)=>event(app.id,'message.translated',message.author.id,'INTERNAL',original,
      {messageId:made?.id,to:target}),applicant?lang:'en');

  if(!applicant)return void await claim(app,message.author.id);
  await db.query(`UPDATE recruitment_applications SET last_applicant_activity_at=NOW(),updated_at=NOW() WHERE id=$1`,[app.id]);
  const source=copy?.attachments?.find?.(isImage)?copy:message;
  const picture=app.waiting_on==='APPLICANT'?source.attachments?.find?.(isImage):null;if(!picture)return;
  const first=await db.query(`UPDATE recruitment_applications SET hours_message_id=$2,hours_attachment_url=$3,hours_submitted_at=NOW(),waiting_on='RECRUITER',updated_at=NOW() WHERE id=$1 AND waiting_on='APPLICANT'`,[app.id,source.id,picture.url]);if(!first.rowCount)return;
  await event(app.id,'verification.hours_received',message.author.id,'APPLICANT','In-game hours screenshot received.',{messageId:source.id});await refresh(app.id);
  const notified=await oneOrNone(`SELECT 1 FROM recruitment_application_events WHERE application_id=$1 AND event_type='application.submitted' AND metadata->>'notified'='true'`,[app.id]);
  if(!notified)await pingRecruiters(message.channel,recruiterRoles(message.guild,s),'An application is ready for review.');
  await message.channel.send(notice(words(app.language).hoursDone));
}

// --- in the background -------------------------------------------------------
async function sweepRecruitment(client:any){
  if(sweepRunning)return;sweepRunning=true;
  try{
    const s=await settings(),enabled=Boolean(s?.enabled);
    if(lastRecruitmentEnabled!==undefined&&lastRecruitmentEnabled!==enabled)await refreshWelcomePanel(client,null,true).catch(()=>{});lastRecruitmentEnabled=enabled;
    const guild=client.guilds.cache.get(guildId);if(!guild)return;
    await db.query(`DELETE FROM recruitment_applications WHERE guild_id=$1 AND status='DRAFT' AND updated_at<NOW()-interval '24 hours'`,[guildId]);
    // Interview channels go once they have been empty for ten minutes, or after two hours.
    const rooms=await many<any>(`SELECT i.id,i.voice_channel_id,i.scheduled_at<=NOW()-interval '2 hours' AS late FROM recruitment_interviews i JOIN recruitment_applications a ON a.id=i.application_id WHERE a.guild_id=$1 AND i.status='ACTIVE' AND i.voice_channel_id IS NOT NULL AND i.updated_at<=NOW()-interval '10 minutes'`,[guildId]);
    for(const i of rooms){
      const ch=await guild.channels.fetch(String(i.voice_channel_id)).catch(()=>null);
      if(ch?.members?.size>0&&!i.late){await db.query(`UPDATE recruitment_interviews SET updated_at=NOW() WHERE id=$1`,[i.id]);continue;}
      if(ch)await ch.delete('Interview finished').catch(()=>{});await db.query(`UPDATE recruitment_interviews SET status='COMPLETED',voice_channel_id=NULL,updated_at=NOW() WHERE id=$1`,[i.id]);
    }
    const recently=(id:string,type:string,hours:number)=>oneOrNone<any>(`SELECT 1 FROM recruitment_application_events WHERE application_id=$1 AND event_type=$2 AND created_at>NOW()-($3::text||' hours')::interval`,[id,type,hours]);
    const minutes=Math.max(0,Number(s.unclaimed_reminder_minutes??120)),roles=recruiterRoles(guild,s);
    if(minutes&&roles.length)for(const app of await many<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND status='RECRUITER_REVIEW' AND waiting_on='RECRUITER' AND assigned_recruiter_id IS NULL AND submitted_at<=NOW()-($2::text||' minutes')::interval`,[guildId,minutes])){
      if(await recently(app.id,'reminder.unclaimed',2))continue;
      const channel=await channelOf(app);
      // A reminder that was posted counts, even if Discord did not let it ping. Otherwise it would come again every minute.
      if(channel&&await pingRecruiters(channel,roles,'This application is still waiting for a recruiter.').catch(()=>null))await event(app.id,'reminder.unclaimed',null,'INTERNAL','Recruiters reminded.');
    }
    const hours=Math.max(0,Number(s.applicant_reminder_hours??24));
    if(hours)for(const app of await many<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND status='RECRUITER_REVIEW' AND waiting_on='APPLICANT' AND updated_at<=NOW()-($2::text||' hours')::interval`,[guildId,hours])){
      if(await recently(app.id,'reminder.applicant',hours))continue;
      const user=await client.users.fetch(String(app.user_id)).catch(()=>null);if(user)await sendBotDm(user,`${words(app.language).remind} <#${app.ticket_channel_id}>`).catch(()=>{});await event(app.id,'reminder.applicant',null,'APPLICANT','Application reminder sent.');
    }
    const quiet=Number(s.auto_close_hours??0);
    if(quiet>0)for(const app of await many<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND status='RECRUITER_REVIEW' AND waiting_on='APPLICANT' AND COALESCE(last_applicant_activity_at,submitted_at,created_at)<=NOW()-($2::text||' hours')::interval AND updated_at<=NOW()-($2::text||' hours')::interval`,[guildId,quiet]))await finishApplication({guildId,id:app.id,actorId:null,status:'CLOSED',reason:'Closed after a long time without an answer.',expectedStatus:app.status}).then(()=>refresh(app.id)).catch(()=>{});
  }catch(e){console.warn('[recruitment] sweep failed',e);}finally{sweepRunning=false;}
}

async function restoreApplicationChannels(client:any){
 const guild=await client.guilds.fetch(guildId);const apps=await many<any>(`SELECT * FROM recruitment_applications WHERE guild_id=$1 AND status='RECRUITER_REVIEW'`,[guildId]);
 for(const app of apps){if(!app.ticket_channel_id)continue;try{const ch=await guild.channels.fetch(app.ticket_channel_id).catch(async(error:any)=>{
  if(Number(error.code)!==10003)throw error;
  const deleted=await db.query(`WITH abandoned AS (
   SELECT id FROM recruitment_applications WHERE guild_id=$1 AND id=$2 AND ticket_channel_id=$3 AND status IN ('RECRUITER_REVIEW') FOR UPDATE
  ), removed_jobs AS (
   DELETE FROM recruitment_completion_jobs WHERE guild_id=$1 AND application_id IN (SELECT id FROM abandoned) RETURNING application_id
  ) DELETE FROM recruitment_applications WHERE id IN (SELECT id FROM abandoned) AND (SELECT count(*) FROM removed_jobs)>=0`,[guildId,app.id,app.ticket_channel_id]);
  if(deleted.rowCount)console.info('[recruitment] Deleted abandoned application whose ticket no longer exists',app.id);
  return null;
 });if(ch?.isTextBased())await showPanels(app,ch);
 }catch(error){console.warn('[recruitment] channel restore failed',app.id,error);}}
}
export function installRecruitment(client:any){
  latestClient=client;
  client.once('clientReady',()=>void restoreApplicationChannels(client).catch(error=>console.warn('[recruitment] restore failed',error)));
  client.on('messageCreate',(message:any)=>void onMessage(message).catch(e=>console.warn('[recruitment] message not handled',e.message??e)));
  const cleanup=setInterval(()=>void sweepRecruitmentCompletion(client,guildId).catch(e=>console.warn('[recruitment-cleanup]',e)),10_000);cleanup.unref();
  const timer=setInterval(()=>void sweepRecruitment(client),60_000);timer.unref();setTimeout(()=>void sweepRecruitment(client),8000).unref?.();
}

async function command(interaction:any){
  if(interaction.commandName==='apply')await startApply(interaction,fromLocale(interaction.locale));
  else if(interaction.commandName==='application'){
    const app=await active(interaction.user.id),w=words(app?.language??fromLocale(interaction.locale));
    if(app?.status==='DRAFT')await interaction.reply({content:w.haveDraft,components:draftButtons(app),flags:hidden});
    else await interaction.reply({content:app?w.open(`<#${app.ticket_channel_id}>`):'You have no open application. Use **/apply** or the welcome channel to start one.',flags:hidden});
  }
  else if(interaction.commandName==='recruitment-tools'){
    const app=await inChannel(String(interaction.channelId));if(!app)throw Error('Use this inside an open application.');
    await staffApplication(interaction,app.id);await interaction.deferReply({flags:hidden});await showPanels(app,interaction.channel,true);await interaction.editReply({content:'The controls are at the bottom now.'});
  }
  else return false;
  return true;
}
async function component(interaction:any){
  const [,action,id,extra]=String(interaction.customId).split(':') as [string,string,string,string];
  if(interaction.isModalSubmit?.()){
    if(action==='part1')await submitPartOne(interaction,asLang(id));
    else if(action==='part2')await submitPartTwo(interaction,id);
    else if(action==='decide')await decide(interaction,id,extra);
    else if(action==='send')await sendResponse(interaction,id);
    else if(action==='vouched')await saveVouch(interaction,id,extra);
    else return false;
    return true;
  }
  if(interaction.isStringSelectMenu?.()){if(action!=='response')return false;await chooseResponse(interaction,id,interaction.values[0]);return true;}
  if(!interaction.isButton?.())return false;
  if(action==='apply')await startApply(interaction,fromLocale(interaction.locale));
  else if(action==='open')await startApply(interaction,asLang(id));
  else if(action==='continue'||action==='cancel'){
    const app=await byId(id),mine=app&&String(app.user_id)===String(interaction.user.id)&&app.status==='DRAFT',w=words(app?.language);
    if(!mine)await interaction.reply({content:w.gone,flags:hidden});
    else if(action==='continue')await interaction.showModal(partTwo(app));
    else{await db.query(`DELETE FROM recruitment_applications WHERE guild_id=$1 AND id=$2 AND user_id=$3 AND status='DRAFT'`,[guildId,id,interaction.user.id]);await interaction.update({content:w.cancelled,components:[]});}
  }
  else if(action==='quick')await press(interaction,id,extra);
  else if(action==='original')await showOriginal(interaction,id);
  else if(action==='vouch')await openVouch(interaction,id,extra);
  else if(action==='withdraw')await withdraw(interaction,id);
  else throw Error('This button is from an older version. Recruiters can use /recruitment-tools for new controls.');
  return true;
}
export async function handleRecruitmentInteraction(interaction:any){
  const mine=interaction.isChatInputCommand?.()?['apply','application','recruitment-tools'].includes(interaction.commandName):String(interaction.customId??'').startsWith('recruitment:');
  if(!mine)return false;
  try{return await (interaction.isChatInputCommand?.()?command(interaction):component(interaction));}
  catch(e:any){
    console.warn('[recruitment]',e.message??e);const content=String(e.message??'That did not work. Try again.').slice(0,500);
    if(interaction.deferred||interaction.replied)await interaction.editReply({content}).catch(()=>{});else await interaction.reply({content,flags:hidden}).catch(()=>{});
    return true;
  }
}
