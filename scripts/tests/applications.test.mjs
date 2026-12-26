// Applications: the form in seven languages, the panels, vouches, translated messages and the fresh start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import * as D from 'discord.js';
import { chunks, translateText } from '../../tools/misfit/channel-threads.mjs';

const root = new URL('../../', import.meta.url), read = (p) => readFile(new URL(p, root), 'utf8');
const strip = async (p) => stripTypeScriptTypes(await read(p)).replace(/^import [\s\S]*?;\n/gm, '').replace(/export /g, '');
const load = (code, deps, names) => Function(...Object.keys(deps), `${code};return {${names}};`)(...Object.values(deps));
const T = load(await strip('apps/controller/src/recruitmentText.ts'), {}, 'LANGUAGES,asLang,fromLocale,languageName,words');
const Panels = load(await strip('apps/controller/src/recruitmentPanels.ts'), { MessageFlags: D.MessageFlags, ...T, process: { env: {} } }, 'VOUCH_ROLE,OPEN,answerPanels,applicantPanel,recruiterPanel,vouchPanel,notice');
const pg = new PGlite();
for (const f of ['017_recruitment_trials', '025_recruitment_guild_choices', '039_game_hubs_lifecycle']) await pg.exec(await read(`packages/db/migrations/${f}.sql`)).catch(async () => { if (f.startsWith('039')) await pg.exec(/CREATE TABLE IF NOT EXISTS recruitment_completion_jobs\([\s\S]*?\);/.exec(await read(`packages/db/migrations/${f}.sql`))[0]); else throw new Error(f); });
const db = { query: async (s, a) => { const r = await pg.query(s, a); return { ...r, rowCount: r.affectedRows ?? r.rows.length }; } }, many = async (s, a) => (await db.query(s, a)).rows, oneOrNone = async (s, a) => (await many(s, a))[0] ?? null;
const plain = (x) => JSON.parse(JSON.stringify(x));
const all = (x, out = []) => { if (Array.isArray(x)) x.forEach((y) => all(y, out)); else if (x && typeof x === 'object') { if (x.type) out.push(x); Object.values(x).forEach((y) => all(y, out)); } return out; };
const says = (m) => all(plain(m)).filter((c) => c.type === 10).map((c) => c.content).join('\n');

test('older applications stop being tracked, and keep their data', async () => {
  const old = randomUUID();
  await db.query(`INSERT INTO recruitment_applications(id,guild_id,user_id,captain_name,status,ticket_channel_id) VALUES($1,'g','kai','Old Kai','INTERVIEW','old-channel')`, [old]);
  await db.query(`INSERT INTO recruitment_completion_jobs(application_id,guild_id) VALUES($1,'g')`, [old]);
  const sql = await read('packages/db/migrations/190_applications_reset.sql');
  await pg.exec(sql); await pg.exec(sql);
  assert.deepEqual(await many(`SELECT guild_id,captain_name,ticket_channel_id FROM recruitment_applications`), [{ guild_id: 'before-reset:g', captain_name: 'Old Kai', ticket_channel_id: 'old-channel' }]);
  assert.equal((await oneOrNone(`SELECT status FROM recruitment_completion_jobs`)).status, 'CANCELLED', 'its channel is not deleted');
});
test('every language has every text, within the limits of Discord', () => {
  assert.deepEqual(T.LANGUAGES.map(l=>l.code).sort(),['de','en','es','fr','ko','ru','zh']);
  const keys = Object.keys(T.words('en')).sort();
  for (const { code, apply } of T.LANGUAGES) {
    const w = T.words(code);
    assert.deepEqual(Object.keys(w).sort(), keys, code);
    assert.ok(apply.includes('ßǾM') && apply.length <= 80);
    for (const k of ['part1', 'part2', 'captain', 'rank', 'timezone', 'why', 'guilds', 'pb', 'activity', 'extra']) assert.ok(w[k].length <= 45, `${code} ${k} has ${w[k].length}`);
    if (code !== 'en') assert.ok(w.translated && keys.filter((k) => typeof w[k] === 'string' && w[k] === T.words('en')[k]).length === 0, code);
  }
  assert.equal(T.fromLocale('zh-TW'), 'zh'); assert.equal(T.fromLocale('es-ES'), 'es'); assert.equal(T.fromLocale('de'), 'de');
});
test('the longest answers fit, and no panel is too large for Discord', () => {
  const app = { id: randomUUID(), user_id: '1', captain_name: 'K'.repeat(80), timezone: 'z'.repeat(100), language: 'ko', status: 'RECRUITER_REVIEW', waiting_on: 'APPLICANT' };
  const answers = ['a', 'b', 'c', 'd', 'e'].map((label) => ({ label, value: 'word '.repeat(400) }));
  const many = Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: 'n' + i, category: 'c' }));
  for (const m of [...Panels.answerPanels(app, answers), Panels.applicantPanel(app), Panels.recruiterPanel(app, many)]) {
    assert.ok(m.flags & D.MessageFlags.IsComponentsV2);
    assert.ok(says(m).length <= 4000); assert.ok(all(m.components).length <= 40);
    for (const r of all(m.components).filter((c) => c.type === 1)) assert.ok(r.components.length <= 5);
  }
  assert.equal(says(Panels.answerPanels(app, answers)).match(/word/g).length, 2000, 'nothing is cut');
  assert.match(says(Panels.applicantPanel(app)), /신청서를 받았습니다/);
  const staff = says(Panels.recruiterPanel(app, []));
  assert.match(staff, /Speaks 한국어/); assert.doesNotMatch(staff, /신청/);
  assert.deepEqual(all(Panels.recruiterPanel({ ...app, language: 'en' }, []).components).filter((c) => c.type === 2).map((b) => b.label), ['Create Interview Voice Channel', 'Accept into BOM', 'Accept into BoM 2', 'Decline', 'Close Ticket', 'Vouch For Applicant', 'Vouch Against Applicant']);
});

// --- a pretend server --------------------------------------------------------
const code = await strip('apps/controller/src/recruitment.ts');
function server() {
  const posts = [], channels = new Map(), calls = [];
  const channel = (id, o = {}) => { const messages = new Map(), c = { id, ...o, isTextBased: () => true, toString: () => `<#${id}>`, delete: async () => channels.delete(id), send: async (b) => { const m = { id: 'm' + (posts.length + 1), channel: id, body: b, flags: new D.MessageFlagsBitField(b.flags), edit: async (x) => { m.body = x; m.edited = true; return m; }, delete: async () => messages.delete(m.id) }; messages.set(m.id, m); posts.push(m); return m; }, messages: { fetch: async (x) => { if (!messages.has(x)) throw Object.assign(new Error('gone'), { code: 10008 }); return messages.get(x); } } }; channels.set(id, c); return c; };
  channel('cat', { type: D.ChannelType.GuildCategory }); channel('1535491287271346317');
  const roles = new Map([['rec', { id: 'rec', toString: () => '<@&rec>' }], [Panels.VOUCH_ROLE, { id: Panels.VOUCH_ROLE }]]); roles.everyone = { id: 'g' };
  const guild = { id: 'g', roles: { cache: roles, everyone: { id: 'g' } }, members: { me: { id: 'bot' } }, channels: { fetch: async (id) => { if (!channels.has(String(id))) throw Object.assign(new Error('Unknown Channel'), { code: 10003 }); return channels.get(String(id)); }, create: async (o) => channel('ch' + (channels.size + 1), o) } };
  const deps = { ...Object.fromEntries(['ActionRowBuilder', 'ButtonBuilder', 'ButtonStyle', 'ChannelType', 'MessageFlags', 'ModalBuilder', 'SlashCommandBuilder', 'TextInputBuilder', 'TextInputStyle'].map((k) => [k, D[k]])), P: D.PermissionFlagsBits, ...T, ...Panels, db, many, oneOrNone, randomUUID, finishApplication: async (x) => calls.push(x), refreshWelcomePanel: async () => {}, sendBotDm: async () => {}, sweepRecruitmentCompletion: async () => {},
    translated: async (t, l) => `[${l}] ${t}`, replaceWithTranslation: async (m, l, saved) => { await saved(m.content, { id: 'copy' }); return { id: 'copy', attachments: m.attachments }; }, process: { env: { DISCORD_GUILD_ID: 'g' } }, fetch: async (url, init) => (calls.push({ url, ...JSON.parse(init.body) }), Response.json({ ok: true })), setInterval: () => ({ unref() {} }), setTimeout: () => ({ unref() {} }) };
  const app = load(code, deps, 'handleRecruitmentInteraction,installRecruitment,onMessage,sweepRecruitment'), handlers = {};
  app.installRecruitment({ once: () => {}, on: (e, f) => { handlers[e] = f; }, guilds: { cache: new Map([['g', guild]]) } });
  const person = (id, own = []) => ({ id, displayName: id, user: { id, tag: id, createdAt: new Date(0), toString: () => `<@${id}>` }, permissions: { has: () => false }, roles: { cache: Object.assign(new Map(own.map((r) => [r, { id: r }])), { some(f) { return [...this.values()].some(f); } }) } });
  async function press(who, customId, { fields, values, channelId } = {}) {
    const out = { replies: [], modal: null };
    const say = async (x) => { out.replies.push(x); i.replied = true; };
    const i = { customId, values, guild, guildId: 'g', channelId, channel: channels.get(channelId), member: who, user: who.user, deferReply: async () => { i.deferred = true; }, reply: say, editReply: say, followUp: say, update: say, showModal: async (m) => { out.modal = m.toJSON(); }, fields: { getTextInputValue: (k) => fields?.[k] ?? '' }, isModalSubmit: () => Boolean(fields), isStringSelectMenu: () => Boolean(values), isButton: () => !fields && !values };
    await app.handleRecruitmentInteraction(i); out.text = out.replies.map((r) => r.content ?? says(r)).join('\n'); return out;
  }
  return { posts, channels, calls, person, press, onMessage: app.onMessage, guild, sweep: () => app.sweepRecruitment({ guilds: { cache: new Map([['g', guild]]) }, users: { fetch: async () => null } }) };
}
const button = (m, label) => all(plain(m)).find((c) => c.type === 2 && c.label === label)?.custom_id;

test('an application in Korean: Korean for the applicant, English for recruiters', async () => {
  await db.query(`INSERT INTO recruitment_settings(guild_id,enabled,ticket_category_id,recruiter_role_ids,screenshot_required) VALUES('g',true,'cat','["rec"]',false) ON CONFLICT(guild_id) DO UPDATE SET enabled=true`);
  await db.query(`INSERT INTO recruitment_canned_responses(id,guild_id,name,body) VALUES($1,'g','Hours','Send your hours.')`, [randomUUID()]);
  const s = server(), kai = s.person('kai'), rec = s.person('rita', ['rec']), voucher = s.person('vic', [Panels.VOUCH_ROLE]), nobody = s.person('nobody');
  const first = await s.press(kai, 'recruitment:open:ko');
  assert.equal(first.modal.title, 'BOM 가입 신청 (1/2)');
  const saved = await s.press(kai, first.modal.custom_id, { fields: { captain: 'Kai', rank: '20', timezone: 'KST', why: '재미' } });
  const second = await s.press(kai, saved.replies[0].components[0].toJSON().components[0].custom_id);
  const sent = await s.press(kai, second.modal.custom_id, { fields: { pb: '많음', activity: '매일' } });
  assert.match(sent.text, /전송되었습니다/);
  const id = /ch\d+/.exec(sent.text)[0], ticket = s.channels.get(id), rule = ticket.permissionOverwrites.find((o) => o.id === Panels.VOUCH_ROLE);
  assert.ok(rule.allow.includes(D.PermissionFlagsBits.ViewChannel) && rule.deny.includes(D.PermissionFlagsBits.SendMessages) && rule.deny.includes(D.PermissionFlagsBits.SendMessagesInThreads));
  const [ping, answers, mine, staff] = s.posts;
  assert.match(says(answers.body), /\[en\] 재미/); assert.match(says(mine.body), /신청 철회|내 가입 신청/); assert.match(says(staff.body), /Recruiters/);
  assert.match(ping.body.content, /^<@&rec>/); assert.deepEqual(ping.body.allowedMentions, { parse: [], roles: ['rec'] });
  const at = { channelId: id };
  // Recruiter controls
  assert.match((await s.press(kai, button(staff.body, 'Accept into BOM'), at)).text, /Only recruiters/);
  assert.match((await s.press(rec, button(staff.body, 'Show Original Answers'), at)).text, /재미/);
  await s.press(rec, button(staff.body, 'Create Interview Voice Channel'), at);
  assert.equal([...s.channels.values()].filter((c) => c.type === D.ChannelType.GuildVoice).length, 1);
  assert.match(says(s.posts.at(-1).body), /음성 채널/);
  assert.match((await s.press(rec, button(staff.body, 'Create Interview Voice Channel'), at)).text, /already is one/);
  const menu = all(plain(staff.body)).find((c) => c.type === 3), draft = await s.press(rec, menu.custom_id, { ...at, values: [menu.options[0].value] });
  assert.equal(draft.modal.components[0].components[0].value, 'Send your hours.');
  await s.press(rec, draft.modal.custom_id, { ...at, fields: { body: 'Send your hours.' } });
  assert.match(says(s.posts.at(-1).body), /\[ko\] Send your hours\./);
  assert.match(says(mine.body), /담당자는 <@rita>/, 'the panel shows who took it');
  // Vouches
  assert.match((await s.press(nobody, button(staff.body, 'Vouch For Applicant'), at)).text, /cannot vouch/);
  assert.match((await s.press(kai, button(staff.body, 'Vouch For Applicant'), at)).text, /yourself/);
  const vouch = await s.press(voucher, button(staff.body, 'Vouch For Applicant'), at);
  await s.press(voucher, vouch.modal.custom_id, { ...at, fields: { note: 'Good gunner' } });
  const post = s.posts.at(-1);
  assert.equal(post.channel, '1535491287271346317'); assert.deepEqual(post.body.allowedMentions.roles, ['rec']); assert.match(says(post.body), /Vouch for Kai[\s\S]*Good gunner/);
  const count = s.posts.length, other = await s.press(voucher, button(staff.body, 'Vouch Against Applicant'), at);
  await s.press(voucher, other.modal.custom_id, { ...at, fields: { note: 'Changed my mind' } });
  assert.equal(s.posts.length, count); assert.match(says(post.body), /against[\s\S]*Changed my mind/); assert.deepEqual(post.body.allowedMentions, { parse: [] });
  // Messages: into English from the applicant, into Korean from a recruiter
  const row = await oneOrNone(`SELECT id FROM recruitment_applications WHERE guild_id='g' AND user_id='kai'`);
  for (const [who, text] of [[kai, '안녕'], [rec, 'Hello'], [nobody, 'Psst']]) await s.onMessage({ guildId: 'g', channelId: id, author: { id: who.id }, member: who, content: text, attachments: [] });
  assert.deepEqual((await many(`SELECT message,metadata->>'to' AS lang FROM recruitment_application_events WHERE application_id=$1 AND event_type='message.translated' ORDER BY id`, [row.id])), [{ message: '안녕', lang: 'en' }, { message: 'Hello', lang: 'ko' }]);
  // The decision, and one application at a time
  assert.match((await s.press(kai, 'recruitment:open:en')).text, /이미 진행 중인 신청/);
  const no = await s.press(rec, button(staff.body, 'Decline'), at); await s.press(rec, no.modal.custom_id, { ...at, fields: { body: '' } });
  assert.deepEqual([s.calls.at(-1).decision, /moving forward/.test(s.calls.at(-1).reason)], ['DECLINE', true]);
  assert.match((await s.press(rec, `recruitment:quick:${randomUUID()}:accept`, at)).text, /no longer tracked/);
});

// --- replacing a message -----------------------------------------------------
async function relay({ answer = (t, l) => `${l}: ${t}`, token = 'x', files = {} } = {}) {
  const log = [], source = (await strip('apps/controller/src/recruitmentTranslate.ts')).replace(/const tools=.*\n/, '');
  const hook = { token: 't', owner: { id: 'bot' }, send: async (b) => { log.push(['send', b]); return { id: 'copy' }; } };
  const channel = { id: 'c' + Math.random(), client: { user: { id: 'bot' } }, fetchWebhooks: async () => new Map([['h', hook]]), messages: { fetch: async () => ({ author: { username: 'rita' }, url: 'https://discord.com/x' }) } };
  const fetch = async (url, init) => { if (files[url]) return new Response(files[url]); log.push(['ask']); const t = answer(init.body, init.headers['X-Languages']); return t === null ? new Response('', { status: 503 }) : Response.json({ [init.headers['X-Languages']]: t }); };
  const { replaceWithTranslation } = load(source, { tools: async () => ({ translateText, chunks }), fetch, process: { env: { MISFIT_LOCAL_TOKEN: token, MISFIT_LOCAL_PORT: '1' } }, setTimeout: (f) => f(), console: { warn() {} } }, 'replaceWithTranslation');
  const message = (content, o = {}) => ({ content, channel, channelId: channel.id, author: { username: 'kai', displayAvatarURL: () => 'https://a/k.png' }, member: { displayName: 'Discord Kai', displayAvatarURL: () => 'https://a/m.png' }, attachments: new Map(), delete: async () => log.push(['delete', content]), ...o });
  return { log, message, run: (m, l = 'en') => replaceWithTranslation(m, l, async (t) => log.push(['saved', t])) };
}
test('a translation takes the place of the message, under the same name and picture', async () => {
  const r = await relay({ files: { 'https://f/1': 'picture' } });
  await r.run(r.message('안녕하세요 @everyone', { reference: { messageId: '9' }, attachments: new Map([['1', { url: 'https://f/1', name: 'hours.png', size: 7 }]]) }));
  assert.deepEqual(r.log.map((x) => x[0]), ['ask', 'send', 'saved', 'delete'], 'the original goes last');
  const b = r.log[1][1];
  assert.match(b.content, /^-# ↩ \[rita\]\(https:\/\/discord\.com\/x\)\nen: 안녕하세요/);
  assert.deepEqual([b.username, b.avatarURL, b.files[0].name, b.allowedMentions], ['d1scord Kai', 'https://a/m.png', 'hours.png', { parse: [] }]);
});
test('a message stays when it needs no translation, or cannot get one', async () => {
  for (const [o, text] of [[{ answer: (t) => t }, 'Hello there'], [{ answer: () => null }, '안녕'], [{ token: '' }, '안녕'], [{}, '   ']]) {
    const r = await relay(o); assert.equal(await r.run(r.message(text)), null);
    assert.ok(!r.log.some((x) => x[0] === 'delete' || x[0] === 'send'), text);
  }
  const r = await relay(); assert.equal(await r.run(r.message('안녕', { attachments: new Map([['1', { url: 'u', name: 'big.zip', size: 2e8 }]]) })), null);
});
test('messages keep their order', async () => {
  const r = await relay(); await Promise.all(['하나', '둘', '셋'].map((t) => r.run(r.message(t))));
  assert.deepEqual(r.log.filter((x) => x[0] === 'delete').map((x) => x[1]), ['하나', '둘', '셋']);
});

test('screenshot tickets ping on submission and translate both ways after a foreign message in an English form',async()=>{
  await db.query(`UPDATE recruitment_settings SET screenshot_required=true,recruiter_role_ids='["rec","rec","g"]' WHERE guild_id='g'`);
  const s=server(),user=s.person('new'),rec=s.person('recruiter',['rec']);
  // Give this mock server a distinct channel id in the shared test database.
  s.channels.set('unrelated',{});
  const saved=await s.press(user,'recruitment:part1:en',{fields:{captain:'New',timezone:'UTC',why:'To play'}});
  const next=await s.press(user,saved.replies[0].components[0].toJSON().components[0].custom_id);
  await s.press(user,next.modal.custom_id,{fields:{pb:'a lot',activity:'daily'}});
  const ping=s.posts[0],channel=s.channels.get(ping.channel);
  assert.match(ping.body.content,/^<@&rec> .*Waiting/);
  assert.deepEqual(ping.body.allowedMentions,{parse:[],roles:['rec']});
  const send=(who,content,attachments=[])=>s.onMessage({id:'pic',guildId:'g',guild:s.guild,channel,channelId:channel.id,author:{id:who.id},member:who,content,attachments});
  await send(user,'안녕하세요');
  await send(rec,'Hi');
  await send(user,'',[{name:'hours.png',url:'https://images.test/1'}]);
  const app=await oneOrNone("SELECT * FROM recruitment_applications WHERE user_id='new'");
  assert.equal(app.language,'en');
  assert.equal(app.screening.translationLanguage,'ko');
  assert.equal(app.waiting_on,'RECRUITER');
  assert.equal(app.hours_attachment_url,'https://images.test/1');
  assert.equal(s.posts.filter(p=>p.body.allowedMentions?.roles?.length).length,1);
  const events=await many("SELECT metadata->>'to' AS lang FROM recruitment_application_events WHERE application_id=$1 AND event_type='message.translated' ORDER BY id",[app.id]);
  assert.deepEqual(events.map(e=>e.lang),['en','ko']);
});

test('webhook permission failure produces a non-pinging reply and keeps the original and its files',async()=>{
  const r=await relay(),m=r.message('Hola @everyone',{id:'source'}),posts=[];
  m.channel.fetchWebhooks=async()=>{throw Object.assign(new Error('Forbidden'),{code:50013});};
  m.channel.send=async body=>{posts.push(body);return {id:'reply'};};
  const copy=await r.run(m);
  assert.equal(copy.id,'reply');
  assert.equal(posts[0].reply.messageReference,'source');
  assert.match(posts[0].content,/en: Hola @everyone/);
  assert.deepEqual(posts[0].allowedMentions,{parse:[],repliedUser:false});
  assert.deepEqual(r.log.map(entry=>entry[0]),['ask','saved']);
});

test('one word of another language does not switch a ticket, two do', () => {
  const { wordsOf } = load(code.slice(code.indexOf('const HINTS'), code.indexOf('async function learnLanguage')), {}, 'wordsOf');
  for (const t of ['Danke for the invite, I play daily', 'Gracias! I am in the EST time zone', 'Los Angeles, sometimes Las Vegas', 'My old guild was called Bonjour', 'I want to pour my time into this but bin there']) assert.equal(wordsOf(t), null, t);
  for (const [t, l] of [['Hola, quiero jugar con vosotros', 'es'], ['¿Puedo entrar?', 'es'], ['Bonjour, je voudrais jouer', 'fr'], ['Ich spiele jeden Tag und möchte beitreten', 'de']]) assert.equal(wordsOf(t), l, t);
});
test('recruiters are reminded once, also when Discord does not let the bot ping the role', async () => {
  await db.query(`UPDATE recruitment_settings SET recruiter_role_ids='["rec"]',unclaimed_reminder_minutes=1,enabled=true WHERE guild_id='g'`);
  const s = server(), ch = await s.guild.channels.create({ name: 'waiting' }), id = randomUUID();
  s.guild.roles.cache.get('rec').mentionable = false; ch.guild = s.guild; ch.permissionsFor = () => ({ has: () => false });
  await db.query(`UPDATE recruitment_applications SET assigned_recruiter_id='x' WHERE guild_id='g'`);
  await db.query(`INSERT INTO recruitment_applications(id,guild_id,user_id,captain_name,status,waiting_on,ticket_channel_id,submitted_at) VALUES($1,'g','slow','Slow','RECRUITER_REVIEW','RECRUITER',$2,NOW()-interval '1 hour')`, [id, ch.id]);
  await s.sweep(); await s.sweep(); await s.sweep();
  assert.equal(s.posts.filter((p) => p.channel === ch.id).length, 1);
});
test('a line without a translation does not hold back the others', async () => {
  const r = await relay({ answer: (t, l) => (t === 'hmm' ? '' : `${l}: ${t}`) });
  await r.run(r.message('안녕\nhmm')); assert.equal(r.log.find((x) => x[0] === 'send')[1].content, 'en: 안녕\nhmm');
  assert.equal(await r.run(r.message('hmm')), null, 'nothing was translated');
});
