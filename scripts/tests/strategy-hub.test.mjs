// Preps that delete themselves, the limit of five saved ones, and deleting and restoring After Action Reports.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../../', import.meta.url), read = (p) => readFile(new URL(p, root), 'utf8');
const pg = new PGlite();
await pg.exec(await read('packages/db/migrations/007_prep_review.sql'));
await pg.exec(`CREATE TABLE member_profiles(guild_id text,user_id text,display_name text,captain_name text);
CREATE TABLE audit_log(id serial,guild_id text,actor_id text,action text,details jsonb);
CREATE TABLE pb_battles(id uuid PRIMARY KEY,guild_id text,port_name text,attacker text,defender text,starts_at timestamptz,rate int,team_size int,status text,revision int DEFAULT 1,updated_at timestamptz);
CREATE TABLE pb_battle_reviews(battle_id uuid PRIMARY KEY REFERENCES pb_battles(id) ON DELETE CASCADE,guild_id text,result text,notes text,report_submitted_at timestamptz,aar_channel_id text,aar_message_id text,aar_posted_at timestamptz,aar_post_error text,aar_revision int DEFAULT 0,aar_posted_revision int DEFAULT 0);
CREATE TABLE pb_aar_images(id uuid,battle_id uuid,guild_id text,position int,created_at timestamptz,mime text,bytes bytea);
CREATE TABLE pb_signups(id uuid,battle_id uuid,guild_id text,confirmed_ship text,fleet_pending boolean);CREATE TABLE pb_aar_scoreboard_meta(battle_id uuid,ally_count int);
CREATE TABLE pb_cancellation_deliveries(battle_id uuid REFERENCES pb_battles(id));
INSERT INTO prep_review_sessions(id,guild_id,kind,title,port_name,created_by,updated_by) VALUES('00000000-0000-4000-8000-000000000001','g','PREP','From before','Aruba','old','old');`);
await pg.exec(await read('packages/db/migrations/192_strategy_hub.sql'));
const query = async (s, a = []) => { const r = await pg.query(s, a); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; };
const many = async (s, a) => (await query(s, a)).rows, oneOrNone = async (s, a) => (await many(s, a))[0] ?? null;
const db = { query }, pool = { connect: async () => ({ query, release() {} }) };
let me = 'kai';
const admins = new Set(['admin']);
async function load(file, names, deps) {
  const src = stripTypeScriptTypes(await read(file)).replace(/^import .*;\n/gm, '').replace(/export /g, '');
  return Function(...Object.keys(deps), src + `;return {${names}};`)(...Object.values(deps));
}
const all = { randomUUID, db, many, oneOrNone, pool, hasDashboardAdminAccess: async () => false, isAdministrator: async (id) => admins.has(id), discordRequest: null, pbRoleOrder: () => 0, setTimeout: () => ({ unref() {} }), setInterval: () => ({ unref() {} }) };
const prep = await load('apps/api/src/prepReview.ts', 'registerPrepReviewRoutes,clearOldPreps', all);
const aar = await load('apps/api/src/pbAar.ts', 'registerAar,clearOldReports', all);
const routes = {}, app = { addHook() {}, log: { warn() {} } };
for (const m of ['get', 'post', 'put', 'delete']) app[m] = (path, ...h) => (routes[m + ' ' + path] = h.at(-1));
const opts = { guildId: 'g', requireMember: async () => ({ member: true }), userId: () => me };
let archived = 0;
prep.registerPrepReviewRoutes(app, opts);
aar.registerAar(app, { ...opts, pbManager: async () => true, isOfficer: async () => true, closePBResult: async () => {}, onArchive: () => archived++ });
async function call(who, route, params = {}, body = {}, q = {}) {
  me = who;
  const reply = { status: 200, code(n) { this.status = n; return this; }, send(b) { this.body = b; return b; } };
  const r = await routes[route]({ params, body, query: q }, reply);
  return { status: reply.status, body: r ?? reply.body };
}
const S = '/v1/prep-review/sessions', one = 'put ' + S + '/:id';
const make = async (who, body = {}) => (await call(who, 'post ' + S, {}, { kind: 'PREP', portName: 'Aruba', ...body })).body;
after(() => setTimeout(() => process.exit(), 50));

test('preps made before this update count as saved', async () => {
  assert.equal((await oneOrNone(`SELECT saved FROM prep_review_sessions WHERE title='From before'`)).saved, true);
});
test('a player can save five preps, the sixth is refused, and deleting one makes room', async () => {
  const mine = [];
  for (let i = 0; i < 6; i++) mine.push(await make('kai'));
  assert.ok(mine.every((p) => p.saved === false));
  for (const p of mine.slice(0, 5)) assert.equal((await call('kai', one, { id: p.id }, { version: 1 })).body.saved, true);
  const sixth = await call('kai', one, { id: mine[5].id }, { version: 1 });
  assert.deepEqual([sixth.status, sixth.body.error], [409, 'prep_limit']);
  assert.equal((await call('kai', one, { id: mine[0].id }, { version: 2 })).body.version, 3, 'a saved prep can still be changed');
  assert.equal((await make('kai', { save: true })).error, 'prep_limit', 'a copy counts too');
  assert.equal((await call('other', one, { id: mine[1].id }, { version: 2 })).body.saved, true, "others can still edit a saved prep, against nobody's limit");
  await call('kai', 'delete ' + S + '/:id', { id: mine[0].id });
  assert.equal((await call('kai', one, { id: mine[5].id }, { version: 1 })).body.saved, true);
});
test('a temporary prep is kept up to date without being saved, and only by its owner', async () => {
  const p = await make('ada'), drawing = [{ id: 'x', tool: 'ship', points: [[1, 2]] }];
  const draft = (await call('ada', one, { id: p.id }, { version: 1, draft: true, drawing })).body;
  assert.deepEqual([draft.saved, draft.version, draft.drawing.length], [false, 2, 1]);
  assert.equal((await many('SELECT 1 FROM prep_review_revisions WHERE session_id=$1', [p.id])).length, 0);
  assert.equal((await call('bob', one, { id: p.id }, { version: 2 })).status, 403);
  const lists = async (who) => (await call(who, 'get /v1/prep-review/bootstrap')).body.sessions.some((s) => s.id === p.id);
  assert.deepEqual([await lists('ada'), await lists('bob')], [true, false]);
  const copy = await make('bob', { save: true, drawing });
  assert.deepEqual([copy.saved, copy.created_by, copy.drawing.length], [true, 'bob', 1]);
});
test('unsaved preps go after a day, saved ones after three months untouched, reviews never', async () => {
  await pg.query('DELETE FROM prep_review_sessions');
  const ids = {};
  for (const [name, body, age] of [['fresh', {}, '23 hours'], ['stale', {}, '25 hours'], ['kept', { save: true }, '89 days'], ['forgotten', { save: true }, '93 days'], ['opened', { save: true }, '93 days'], ['review', { kind: 'REVIEW' }, '2 years']]) {
    ids[name] = (await make('zed', body)).id;
    await pg.query(`UPDATE prep_review_sessions SET touched_at=now()-$2::interval WHERE id=$1`, [ids[name], age]);
  }
  await call('someone', 'get ' + S + '/:id', { id: ids.opened });
  assert.equal(await prep.clearOldPreps('g'), 2);
  const left = new Set((await many('SELECT id FROM prep_review_sessions')).map((r) => r.id));
  assert.deepEqual(Object.keys(ids).filter((n) => left.has(ids[n])), ['fresh', 'kept', 'opened', 'review']);
  assert.equal((await call('zed', 'get ' + S + '/:id', { id: ids.stale })).status, 404);
  assert.equal((await call('zed', 'get ' + S + '/:id', { id: 'not-an-id' })).status, 404);
});

const report = async (status = 'FINISHED', written = true) => {
  const id = randomUUID();
  await pg.query(`INSERT INTO pb_battles(id,guild_id,port_name,status) VALUES($1,'g','Aruba',$2)`, [id, status]);
  if (written) await pg.query(`INSERT INTO pb_battle_reviews(battle_id,guild_id,result,report_submitted_at) VALUES($1,'g','WIN',now())`, [id]);
  return id;
};
const R = '/v1/wosb/aar-reports', listed = async (who, archive) => (await call(who, 'get ' + R, {}, {}, archive ? { archived: '1' } : {})).body.reports?.map((r) => r.id);
test('only administrators delete reports, and a deleted one can be restored as it was', async () => {
  const id = await report('CLOSED');
  assert.equal((await call('officer', 'delete ' + R + '/:id', { id })).status, 403);
  assert.equal((await call('admin', 'delete ' + R + '/:id', { id })).status, 200);
  assert.equal((await call('admin', 'delete ' + R + '/:id', { id })).status, 404);
  assert.deepEqual([(await listed('admin')).includes(id), (await listed('admin', true)).includes(id)], [false, true]);
  assert.equal((await call('officer', 'get ' + R, {}, {}, { archived: '1' })).status, 403);
  assert.equal((await call('officer', 'post ' + R + '/:id/restore', { id })).status, 403);
  assert.equal((await call('admin', 'post ' + R + '/:id/restore', { id })).status, 200);
  const b = await oneOrNone('SELECT status,deleted_at,deleted_by FROM pb_battles WHERE id=$1', [id]);
  assert.deepEqual([b.status, b.deleted_at, b.deleted_by], ['CLOSED', null, null]);
  assert.equal(archived, 2);
  assert.deepEqual((await many('SELECT action FROM audit_log ORDER BY id')).map((r) => r.action), ['aar.delete', 'aar.restore']);
  assert.equal((await call('admin', 'delete ' + R + '/:id', { id: await report('OPEN', false) })).status, 404, 'a battle that is still open is not a report');
});
test('deleted reports go for good after a year, and nothing else does', async () => {
  const old = await report(), recent = await report(), live = await report(), before = await report('DELETED');
  for (const id of [old, recent]) await call('admin', 'delete ' + R + '/:id', { id });
  await pg.query(`UPDATE pb_battles SET deleted_at=now()-interval '366 days' WHERE id=$1`, [old]);
  await pg.query('INSERT INTO pb_cancellation_deliveries VALUES($1)', [old]);
  assert.equal(await aar.clearOldReports('g'), 1);
  const left = (await many('SELECT id FROM pb_battles')).map((r) => r.id);
  assert.deepEqual([old, recent, live, before].map((id) => left.includes(id)), [false, true, true, true]);
});
