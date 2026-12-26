import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readdir, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import Fastify from 'fastify';
import {PGlite} from '@electric-sql/pglite';
import {loadModules} from './helpers/loadModules.mjs';

const root = new URL('../../', import.meta.url);
const kind = (v) => Object.prototype.toString.call(v);
const encode = (v) => (v === undefined ? null : kind(v) === '[object Date]' ? v.toISOString() : v && typeof v === 'object' ? JSON.stringify(v) : v);

test('A feed posts only what is new, once, and only what it was told to follow', async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const folder = new URL('packages/db/migrations/', root);
  for (const f of (await readdir(folder)).filter((f) => f.endsWith('.sql')).sort()) await pg.exec(await readFile(new URL(f, folder), 'utf8'));
  const query = async (sql, values = []) => {
    const r = await pg.query(sql, values.map(encode));
    return {rows: r.rows, rowCount: r.affectedRows || r.rows.length};
  };
  const start = Math.floor(Date.now() / 1000) - 86400, sent = [], kv = new Map(), intervals = [];
  let posts = [1, 2, 3].map((n) => ({n, at: start + n}));
  const redis = {
    set: async (k, v, ...options) => (options.includes('NX') && kv.has(k) ? null : (kv.set(k, v), 'OK')),
    del: async (k) => kv.delete(k), exists: async (k) => Number(kv.has(k)), incr: async () => 1, expire: async () => 1,
  };
  const fetch = async (url, options) => {
    if (String(url).includes('reddit.com')) return Response.json({data: {children: posts.map((p) => ({data: {name: 't3_' + p.n, title: 'Post ' + p.n, author: 'a', permalink: '/p/' + p.n, created_utc: p.at}}))}});
    sent.push([String(url).split('/').at(-2), JSON.parse(options.body).embeds[0].title]);
    return Response.json({id: '9'});
  };
  const context = vm.createContext({
    console: {...console, log() {}}, process: {env: {DISCORD_BOT_TOKEN: 'x', INTERNAL_API_TOKEN: 'x'}}, Buffer, URL, URLSearchParams, AbortSignal, fetch, setTimeout: (f, ms) => (ms < 1000 ? setTimeout(f, ms) : {unref() {}}),
    setInterval: (f) => (intervals.push(f), {unref() {}}),
  });
  const m = await loadModules(fileURLToPath(new URL('apps/api/dist/automationSocial.js', root)), {
    context,
    replace: (s) => ({
      '@bom/db': {db: {query}, many: async (...a) => (await query(...a)).rows, oneOrNone: async (...a) => (await query(...a)).rows[0] ?? null},
      '@bom/redis': {redis}, './authz.js': {discordContext: async () => ({})},
    })[s],
  });
  const app = Fastify();
  t.after(() => app.close());
  m.registerAutomationSocialRoutes(app, {guildId: 'g', requireAdmin: async () => true, userId: () => '1'});
  m.startSocialEngine('g');
  const [poll, deliver] = intervals;
  const settled = async (done) => {
    for (let i = 0; i < 200 && !(await done()); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(await done());
  };
  const check = async () => {
    sent.length = 0;
    await query('UPDATE social_feeds SET last_checked_at=NULL');
    poll();
    await settled(async () => (await query('SELECT 1 FROM social_feeds WHERE last_checked_at IS NOT NULL')).rows.length && ![...kv.keys()].some((k) => k.startsWith('social:feed:')));
    deliver();
    await settled(async () => !(await query("SELECT 1 FROM social_deliveries WHERE status='PENDING'")).rows.length);
    return [...sent];
  };
  const save = async (values) => {
    const r = await app.inject({method: 'PUT', url: '/v1/admin/social/feeds', payload: {provider: 'REDDIT', sourceInput: 'x', targetChannelId: '100', eventTypes: ['POST'], ...values}});
    assert.equal(r.statusCode, 200, r.body);
    return r.json().id;
  };
  const later = (n) => ({n, at: Math.floor(Date.now() / 1000) + 60});

  const id = await save({config: {titleIncludes: 'post'}});
  assert.deepEqual(await check(), [], 'what was online before the feed was added stays unposted');
  posts.push(later(4));
  assert.deepEqual(await check(), [['100', 'Post 4']]);
  assert.deepEqual(await check(), []);
  await save({id, accountKey: 'x', targetChannelId: '200', config: {titleIncludes: 'post'}});
  assert.deepEqual(await check(), [], 'another channel gets new posts only');
  posts.push(later(5));
  assert.deepEqual(await check(), [['200', 'Post 5']]);
  posts.push({...later(6)});
  await save({id, accountKey: 'x', targetChannelId: '200', config: {titleIncludes: 'nothing'}});
  await save({id, accountKey: 'x', targetChannelId: '200', config: {}});
  assert.deepEqual(await check(), [], 'a wider filter does not bring back what it had left out');
  posts = [7, 8].map((n) => ({n, at: start}));
  await save({id, accountKey: 'other', targetChannelId: '200'});
  assert.deepEqual(await check(), [], 'another account starts from now as well');

  const picked = await app.inject({method: 'POST', url: '/v1/admin/social/import/' + id, payload: {items: [{externalId: 't3_7', contentType: 'POST', title: 'Post 7'}]}});
  assert.deepEqual(picked.json(), {ok: true, queued: 1});
  assert.deepEqual(await check(), [['200', 'Post 7']], 'an old post can still be posted by hand');
});
