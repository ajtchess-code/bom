// Guilds joining and leaving the alliance, and the "I am in the Alliance" button.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import * as D from 'discord.js';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
process.env.DISCORD_BOT_TOKEN ??= 'none';
process.env.DISCORD_GUILD_ID ??= '1';
const { whoLeaves, copyOf, ledGuilds } = await import('../../apps/api/dist/alliance.js');
const { ALLIANCE, allianceApiAllowed } = await import('../../packages/shared/dist/index.js');

// A real database and a pretend server for the button.
const pg = new PGlite();
await pg.exec(`CREATE TABLE guild_prefix_rules(guild_id text,role_id text,prefix text);CREATE TABLE role_connections(guild_id text,source_role_id text,destination_role_ids jsonb);`);
await pg.exec(await readFile(new URL('../../packages/db/migrations/' + (await readdir(new URL('../../packages/db/migrations/', import.meta.url))).find((f) => f.endsWith('alliance_onboarding.sql')), import.meta.url), 'utf8'));
await pg.query(`INSERT INTO guild_prefix_rules VALUES('g','kkg','[KKG]'),('g','bom','[BOM]')`);
await pg.query(`INSERT INTO role_connections VALUES('g','kkg',$1)`, [JSON.stringify([ALLIANCE.member])]);
const db = { query: async (s, a) => { const r = await pg.query(s, a); return { ...r, rowCount: r.affectedRows ?? r.rows.length }; } }, many = async (s, a) => (await db.query(s, a)).rows, oneOrNone = async (s, a) => (await many(s, a))[0] ?? null;
const src = stripTypeScriptTypes(await readFile(new URL('../../apps/controller/src/alliance.ts', import.meta.url), 'utf8')).replace(/^import .*;\n/gm, '').replace(/export /g, '');
const deps = { db, many, oneOrNone, randomUUID, ALLIANCE, ...Object.fromEntries(['ActionRowBuilder', 'ButtonBuilder', 'ButtonStyle', 'EmbedBuilder', 'MessageFlags', 'PermissionFlagsBits', 'StringSelectMenuBuilder'].map((k) => [k, D[k]])) };
const { handleAllianceInteraction } = Function(...Object.keys(deps), src + ';return {handleAllianceInteraction};')(...Object.values(deps));
after(() => setTimeout(() => process.exit(), 50));

test('people of other guilds, the owner, bots and higher roles are never kicked', () => {
  const m = (id, roles, bot = false) => ({ user: { id, bot }, roles });
  const { leave, stay } = whoLeaves({ roleId: 'KKG', others: new Map([['BOM', 'BOM'], ['DED', '[DED]']]), positions: new Map([['KKG', 2], ['ADMIN', 9], ['BOM', 5]]), botTop: 8, ownerId: 'owner',
    members: [m('a', ['KKG']), m('b', ['KKG', 'BOM']), m('c', ['KKG', 'DED']), m('owner', ['KKG']), m('bot', ['KKG'], true), m('admin', ['KKG', 'ADMIN']), m('x', ['DED'])] });
  assert.deepEqual(leave.map((x) => x.user.id), ['a']);
  assert.deepEqual(stay.map((x) => [x.member.user.id, x.why]), [['b', 'Also in BOM'], ['c', 'Also in [DED]'], ['owner', 'Owns the server'], ['bot', 'Is a bot'], ['admin', "Has a role above the bot's"]]);
});
test('a new guild role is a copy of the template with its own tag', () => {
  assert.deepEqual(copyOf({ name: 'DED', permissions: '1024', hoist: true, mentionable: false, color: 5 }, '[DED]', 'KKG'), { name: 'KKG', permissions: '1024', hoist: true, mentionable: false, color: 5 });
  assert.equal(copyOf({ name: '⚔ DED Guild' }, '[DED]', 'KKG').name, '⚔ KKG Guild');
});
test('leaders only reach their own guild', () => {
  const rules = [{ roleId: '1', prefix: '[DED]' }, { roleId: '2', prefix: '[KKG]' }];
  assert.deepEqual(ledGuilds([ALLIANCE.leader, '2'], rules).map((g) => g.prefix), ['[KKG]']);
  assert.deepEqual(ledGuilds(['2'], rules), []);
  assert.ok(allianceApiAllowed('/v1/alliance/self', 'POST'));
  assert.ok(!allianceApiAllowed('/v1/alliance/guilds', 'GET'));
});

function server() {
  const roles = new D.Collection(), members = new Map(), sent = [];
  for (const id of ['kkg', 'bom', ALLIANCE.leader]) roles.set(id, { id, name: id, get members() { return new D.Collection([...members].filter(([, m]) => m.roles.cache.has(id))); } });
  const guild = { id: 'g', roles: { cache: roles }, memberCount: 0, members: { cache: { size: 99 }, fetch: async (q) => { if (!members.has(q.user)) throw Object.assign(new Error('Unknown Member'), { code: 10007 }); return members.get(q.user); } },
    channels: { fetch: async (id) => (assert.equal(id, ALLIANCE.channel), { id, isTextBased: () => true, send: async (m) => (sent.push(m), { id: 'msg' + sent.length }) }) } };
  const join = (id, own = [], admin = false) => { const m = { id, guild, displayName: id, user: { id, username: id, tag: id, bot: false, createdTimestamp: 0 }, dms: [], toString: () => `<@${id}>`, displayAvatarURL: () => 'https://x/y.png', permissions: { has: () => admin }, send: async (x) => m.dms.push(x.content), roles: { cache: new Map(own.map((r) => [r, 1])), add: async (r) => m.roles.cache.set(r, 1) } }; members.set(id, m); return m; };
  const press = async (m, customId, values) => { const out = [], edits = []; const i = { customId, values, guild, guildId: 'g', member: m, user: { ...m.user, toString: m.toString }, deferReply: async () => {}, deferUpdate: async () => {}, editReply: async (x) => out.push(x), message: { content: 'c', embeds: [{ title: 't' }], edit: async (x) => edits.push(x) } }; await handleAllianceInteraction(i); return { text: out[0]?.content, reply: out[0], edits }; };
  return { join, press, sent, members };
}
test('a request pings only the leaders of that guild, and only they can decide it, once', async () => {
  const s = server(), kai = s.join('kai'), leader = s.join('leader', [ALLIANCE.leader, 'kkg']), other = s.join('other', [ALLIANCE.leader]);
  s.join('crew', ['kkg']);
  const start = await s.press(kai, 'alliance:start');
  assert.deepEqual(start.reply.components.flatMap((r) => r.toJSON().components[0].options.map((o) => o.label)), ['[KKG]'], 'BOM is not a choice');
  assert.match((await s.press(kai, 'alliance:pick:0', ['kkg'])).text, /was sent/);
  assert.deepEqual(s.sent[0].allowedMentions, { parse: [], users: ['leader'] });
  assert.deepEqual(s.sent[0].components[0].toJSON().components.map((b) => [b.label, b.style]), [['Approve', 3], ['Deny', 4]]);
  assert.match((await s.press(kai, 'alliance:pick:0', ['kkg'])).text, /waiting/);
  const yes = s.sent[0].components[0].toJSON().components[0].custom_id;
  assert.match((await s.press(other, yes)).text, /Only an alliance leader/);
  const both = await Promise.all([s.press(leader, yes), s.press(leader, yes)]);
  assert.equal(both.filter((x) => /now has the role/.test(x.text)).length, 1);
  assert.ok(kai.roles.cache.has('kkg'));
  assert.match((await s.press(kai, 'alliance:start')).text, /already have the role/);
});
test('a denied request closes, tells the member, and cannot be repeated at once', async () => {
  const s = server(), mia = s.join('mia'), admin = s.join('admin', [], true);
  await s.press(mia, 'alliance:pick:0', ['kkg']);
  assert.match(s.sent[0].content, /no alliance leader/);
  const no = s.sent[0].components[0].toJSON().components[1].custom_id, answer = await s.press(admin, no);
  assert.deepEqual(answer.edits[0].components, []);
  assert.ok(!mia.roles.cache.has('kkg'));
  assert.match(mia.dms[0], /denied/);
  assert.match((await s.press(mia, 'alliance:pick:0', ['kkg'])).text, /a moment ago/);
  assert.match((await s.press(mia, 'alliance:pick:0', ['bom'])).text, /not in the alliance/);
});
test('a failed role change leaves the request open', async () => {
  const s = server(), lee = s.join('lee'), admin = s.join('admin', [], true);
  await s.press(lee, 'alliance:pick:0', ['kkg']);
  const yes = s.sent[0].components[0].toJSON().components[0].custom_id, add = lee.roles.add;
  lee.roles.add = async () => { throw new Error('Missing Permissions'); };
  assert.match((await s.press(admin, yes)).text, /still open/);
  lee.roles.add = add;
  assert.match((await s.press(admin, yes)).text, /now has the role/);
});

test('My Guild requires an allied guild role even for admins and rechecks changes', async () => {
  const { z } = await import('zod'), { default: Fastify } = await import('fastify');
  const { pbAllyPathAllowed } = await import('../../apps/api/dist/pbAllies.js');
  const a='100000000000000001', b='100000000000000002', home='100000000000000003';
  const source = stripTypeScriptTypes(await readFile(new URL('../../apps/api/src/alliance.ts',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace(/export /g,'');
  let roles=[home,ALLIANCE.leader];
  const target={user:{id:b,username:'Other'},roles:[b,home]};
  const mocks={
    z,ALLIANCE,setInvite:assert.fail,restoreLogos:async()=>{},profiles:async(_,ids)=>{assert.deepEqual(ids,[a]);return new Map();},
    many:async sql=>sql.includes('guild_prefix_rules')?[a,b,home].map((role_id,i)=>({role_id,prefix:['[FAT]','[DED]','[BOM]'][i]})):
      [a,b].map(source_role_id=>({source_role_id,destination_role_ids:[ALLIANCE.member]})),
    discord:async path=>path.includes('?')?[target,{user:{id:a},roles}]:path.endsWith(a)?{roles}:target
  };
  const register=Function(...Object.keys(mocks),source+';return registerAllianceRoutes;')(...Object.values(mocks));
  const app=Fastify(),url='/v1/alliance/self';
  try {
    register(app,{guildId:'g',requireMember:async()=>({member:true}),userId:()=>a,isAdmin:async()=>true});
    assert.equal((await app.inject(url)).statusCode,403);
    roles=[a,home,ALLIANCE.officer];
    const office=(await app.inject(url)).json().guilds;
    assert.deepEqual(office.map(g=>g.tag),['FAT']);
    assert.deepEqual(office[0].members,[]);
    roles=[a,home,ALLIANCE.leader];
    assert.deepEqual((await app.inject(url)).json().guilds[0].members.map(m=>m.id),[a]);
    assert.equal((await app.inject({url,method:'POST',payload:{roleId:b,userId:b,role:'leader'}})).statusCode,403);
    for(const role of [b,home]){
      assert.equal((await app.inject({url:url+'/'+role+'/logo',method:'PUT',payload:{data:null}})).statusCode,403);
    }
    roles=[a];
    assert.equal((await app.inject({url:url+'/'+a+'/invite',method:'PUT',payload:{invite:''}})).statusCode,403);
    for(const allow of [allianceApiAllowed,pbAllyPathAllowed]){
      const base=url+'/'+a+'/webhooks',row=base+'/'+randomUUID();
      assert.ok(allow(base,'GET')&&allow(base,'POST')&&allow(row,'DELETE')&&allow(row+'/sync','POST'));
      assert.ok(!allow(base,'DELETE')&&!allow(row,'POST')&&!allow(row+'/sync','GET')&&!allow(base+'/other','POST'));
    }
  } finally {await app.close();}
});
