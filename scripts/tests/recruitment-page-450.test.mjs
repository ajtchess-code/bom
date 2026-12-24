// Who may read applications on the dashboard, and what they see.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PGlite } from '@electric-sql/pglite';
const root = new URL('../../', import.meta.url), read = (p) => readFile(new URL(p, root), 'utf8');
const { messageText } = await import('../../packages/shared/dist/index.js');
after(() => setTimeout(() => process.exit(), 50));

const js = ts.transpileModule(await read('apps/dashboard/app/dashboard/recruitment/page.tsx'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
async function page(summary, status = 200) {
  const calls = [], mod = { exports: {} };
  const internalFetch = async (path) => { calls.push(path); return { status, ok: status === 200, json: async () => summary }; };
  const require = (name) => name === '@/lib/api' ? { internalFetch } : name === 'next/navigation' ? { redirect: () => { throw Error('REDIRECT'); } } : name === 'react/jsx-runtime' ? { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) } : { default: 'Applicants' };
  vm.runInNewContext('(function(require,module,exports){' + js + '})', { process: { env: { DISCORD_GUILD_ID: 'guild' } } })(require, mod, mod.exports);
  try { return { result: await mod.exports.default(), calls }; } catch (error) { return { error, calls }; }
}
const pg = new PGlite();
await pg.exec(`CREATE TABLE member_profiles(guild_id text,user_id text,display_name text,username text);
CREATE TABLE recruitment_settings(guild_id text PRIMARY KEY,recruiter_role_ids jsonb DEFAULT '["recruiter"]',community_feedback_role_id text);INSERT INTO recruitment_settings(guild_id) VALUES('g');
CREATE TABLE recruitment_canned_responses(guild_id text);INSERT INTO recruitment_canned_responses VALUES('g');
CREATE TABLE recruitment_applications(id uuid PRIMARY KEY,guild_id text,user_id text,captain_name text,game_rank int,timezone text,why_bom text,pb_experience text,previous_guilds text,activity_expectation text,extra text,language text DEFAULT 'en',status text,decision_reason text,decision_by text,submitted_at timestamptz,closed_at timestamptz,ticket_channel_id text,created_at timestamptz DEFAULT now());
CREATE TABLE recruitment_completion_jobs(application_id uuid,transcript jsonb,transcript_state text);
CREATE TABLE recruitment_applicant_feedback(application_id uuid,author_id text,kind text,note text,created_at timestamptz DEFAULT now());`);
const db = { query: async (s, a = []) => { const r = await pg.query(s, a); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } };
const many = async (s, a) => (await db.query(s, a)).rows, oneOrNone = async (s, a) => (await many(s, a))[0] ?? null;
const people = { rec: ['recruiter'], admin: [], kid: [] };
let me = '', channel = () => [];
const fetch_ = async (url) => { const u = new URL(url), r = channel(u); return r ? Response.json(r) : new Response('{}', { status: 404 }); };
const src = stripTypeScriptTypes(await read('apps/api/src/recruitment.ts')).replace(/^import .*;\n/gm, '').replace(/export /g, '');
const deps = { randomUUID, z, db, many, oneOrNone, finishApplication: null, pool: null, messageText, discordAccess: async (id) => ({ roles: people[id] }), discordContext: null, hasDashboardAdminAccess: async (id) => id === 'admin', fetch: fetch_ };
const routes = {}, app = Object.fromEntries(['get', 'post', 'put', 'delete'].map((m) => [m, (p, h) => (routes[`${m} ${p}`] = h)]));
Function(...Object.keys(deps), src + ';return registerRecruitmentRoutes;')(...Object.values(deps))(app, { guildId: 'g', requireMember: async () => ({ member: true }), requireAdmin: async () => true, userId: () => me });
async function call(who, path, id) { me = who; const reply = { status: 200, code(n) { this.status = n; return this; }, send(b) { return b; } }; const body = await routes['get ' + path]({ params: { id } }, reply); return { status: reply.status, body }; }
const T = '/v1/recruitment/applications/:id/transcript', done = randomUUID(), open = randomUUID();
await pg.query(`INSERT INTO recruitment_applications(id,guild_id,user_id,captain_name,status,ticket_channel_id) VALUES($1,'g','kid','Kid','DECLINED','1'),($2,'g','kid','Kid','RECRUITER_REVIEW','2'),($3,'g','x','Draft','DRAFT',NULL),($4,'before-reset:g','y','Old','ACCEPTED',NULL)`, [done, open, randomUUID(), randomUUID()]);
await pg.query(`INSERT INTO recruitment_completion_jobs VALUES($1,$2,'COMPLETE')`, [done, JSON.stringify([{ id: '20', at: '2026-12-02', author: { id: 'rec', name: 'Rec' }, content: 'Hello', attachments: [] }, { id: '3', at: '2026-12-01', author: { id: 'bot', name: 'BOM', bot: true }, content: '', components: [{ type: 17, components: [{ type: 10, content: '## Kid' }, { type: 9, components: [{ type: 10, content: 'Rank 20' }], accessory: { type: 2, label: 'x' } }] }], attachments: [] }, { id: '4', at: '2026-12-01', author: { id: 'bot' }, content: '', attachments: [] }])]);

test('an applicant only gets the way to their own open channel, a recruiter gets the list', async () => {
  const own = await page({ access: 'applicant', application: { id: 'a', ticket_channel_id: 'channel', status: 'RECRUITER_REVIEW' } });
  assert.match(JSON.stringify(own.result), /https:\/\/discord.com\/channels\/guild\/channel/);
  assert.doesNotMatch(JSON.stringify((await page({ access: 'applicant', application: { id: 'a', ticket_channel_id: 'channel', status: 'DECLINED' } })).result), /discord.com/);
  const list = await page({ access: 'recruiter', guildId: 'guild', applications: [{ id: 'a' }] });
  assert.equal(list.result.type, 'Applicants');
  for (const r of [own, list]) assert.deepEqual(r.calls, ['/v1/recruitment/summary']);
});
test('unauthorized summaries redirect', async () => assert.match((await page({}, 403)).error.message, /REDIRECT/));

test('only the Recruiter role reads applications: not admins, not applicants', async () => {
  for (const who of ['admin', 'kid']) {
    assert.equal((await call(who, '/v1/recruitment/summary')).body.access, 'applicant');
    assert.equal((await call(who, T, done)).status, 403);
  }
  assert.deepEqual((await call('rec', '/v1/recruitment/summary')).body.applications.map((a) => a.captain_name + a.status), ['KidRECRUITER_REVIEW', 'KidDECLINED']);
});
test('a finished application shows its stored conversation in order, with the text of panels', async () => {
  const { body } = await call('rec', T, done);
  assert.deepEqual(body.messages.map((m) => [m.id, m.text]), [['3', '## Kid\nRank 20'], ['20', 'Hello']]);
  assert.deepEqual(body.earlier.map((e) => e.id), [open]);
});
test('an open one is read from its channel, page by page, and a lost channel is explained', async () => {
  const asked = [];
  channel = (u) => { asked.push(u.search); assert.match(u.pathname, /channels\/2\/messages$/); return u.searchParams.get('before') ? [{ id: '1', timestamp: 'a', author: { id: 'kid', username: 'kid' }, content: 'first', attachments: [{ filename: 'hours.png', url: 'https://x' }] }] : Array.from({ length: 100 }, (_, i) => ({ id: String(200 - i), timestamp: 'b', author: { id: 'rec' }, content: 'm' + i })); };
  const { body } = await call('rec', T, open);
  assert.deepEqual(asked, ['?limit=100', '?limit=100&before=101']);
  assert.equal(body.messages.length, 101);
  assert.deepEqual([body.messages[0].text, body.messages[0].files], ['first', [{ name: 'hours.png', url: 'https://x' }]]);
  channel = () => null;
  assert.match((await call('rec', T, open)).body.problem, /no longer exists/);
  assert.equal((await call('rec', T, 'nonsense')).status, 404);
});
