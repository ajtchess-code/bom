import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';
import { registerCourier, planRuns, parseContract } from '../../apps/api/src/courier.ts';
import {
  channelId,
  courierMessages,
  deliverCourierDMs,
  pickUp,
  syncCourierBoard,
} from '../../apps/controller/src/courier.ts';
import {
  allianceApiAllowed,
  allianceDashboardPath,
  allianceSchedulerApiAllowed,
} from '../../packages/shared/src/allianceAccess.ts';

const base = '/v1/wosb/courier';
const cargo = {
  item: 'Heavy Shot',
  quantity: 2000,
  weight: '11.125',
  payment: '120.40',
  tax: '20.35',
  origin: 'Aruba',
  destination: 'Fiji',
};
test('alliance can post and manage courier runs with tightly scoped routes', () => {
  assert.ok(allianceDashboardPath('/dashboard/courier'));
  const id = randomUUID();
  assert.ok(allianceApiAllowed(base, 'POST'));
  assert.ok(allianceApiAllowed(base + '/catalogue', 'GET'));
  for (const a of ['claim', 'complete', 'release', 'cancel'])
    assert.ok(allianceApiAllowed(base + '/' + id + '/' + a, 'POST'));
  assert.ok(!allianceApiAllowed(base + '/admin', 'POST'));
  assert.ok(!allianceApiAllowed(base + '/catalogue', 'POST'));
  assert.ok(allianceSchedulerApiAllowed('/v1/wosb/port-battles/' + id, 'PATCH'));
  assert.ok(!allianceSchedulerApiAllowed('/v1/wosb/port-battles/' + id + 'suffix', 'PATCH'));
});
test('arbitrary cargo names and precise amounts, reject invalid fields', () => {
  assert.ok(parseContract({ ...cargo, item: '特殊貨物', tax: 0 }));
  for (const bad of [
    { item: ' ' },
    { destination: '  ARUBA ' },
    { quantity: 1.2 },
    { quantity: 0 },
    { tax: 130 },
    { payment: -1 },
    { tax: '0.001' },
    { tax: '' },
    { weight: 0 },
    { weight: '0.0001' },
    { origin: null },
  ])
    assert.equal(parseContract({ ...cargo, ...bad }), null);
});
test('order deliveries to avoid empty trips, include return trips and exclude self', () => {
  const r = (id, origin, destination, net = '1', poster_id = 'p') => ({
    id,
    origin,
    destination,
    net,
    poster_id,
    carrier_id: 'c',
  });
  const plan = planRuns(
    [r(2, 'b', 'C'), r(1, 'A', 'B'), r(3, 'C', 'D')],
    [r(4, 'd', 'C'), r(5, 'D', 'F', '20'), r(6, 'D', 'A', '50', 'c')],
  );
  assert.deepEqual(
    plan.map((p) => p.id),
    [1, 2, 3],
  );
  assert.deepEqual(plan[2].next, [
    { id: 5, back: false },
    { id: 4, back: true },
  ]);
});
test('Discord board shows every listing once, respects select and embed limits and disables mentions', () => {
  const rows = Array.from({ length: 320 }, () => ({
    ...cargo,
    id: randomUUID(),
    net: '100.05',
    poster_name: '@here',
  }));
  const pages = courierMessages(rows, 'https://dashboard.example.org');
  assert.ok(pages.length > 1 && pages[0].components.length > 1);
  const ids = [];
  for (const p of pages) {
    assert.ok(p.embeds[0].description.length <= 4096);
    assert.deepEqual(p.allowedMentions.parse, []);
    assert.ok(p.components.length <= 5);
    for (const c of p.components) {
      const options = c.components[0].options;
      assert.ok(options.length <= 25);
      ids.push(...options.map((o) => o.value));
    }
  }
  assert.deepEqual(
    ids,
    rows.map((r) => r.id),
  );
  assert.equal(courierMessages([], '')[0].components.length, 0);
});
test('database, Discord pickup, privacy, completion queue and board persistence', async (t) => {
  const db = new PGlite(),
    app = Fastify();
  t.after(async () => {
    await app.close();
    await db.close();
  });
  const migration = await readFile(
    new URL('../../packages/db/migrations/185_courier.sql', import.meta.url),
    'utf8',
  );
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(
    "CREATE TABLE wiki_records(name text,kind text,active boolean); INSERT INTO wiki_records VALUES ('Old Dock','trade_port',true),('Wool','item',true)",
  );
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const opts = {
    pool,
    guildId: 'g',
    ports: ['Aruba'],
    itemNames: async () => ['Cannon Ball'],
    userId: (r) => r.headers.uid,
    requireMember: async (r) => ({
      member: true,
      displayName: r.headers.uid,
      allianceOnly: r.headers.uid === 'ally',
      guestOnly: r.headers.uid === 'guest',
      pbOnly: r.headers.uid === 'pb',
    }),
  };
  registerCourier(app, opts);
  const call = async (uid, path = '', body) => {
    const r = await app.inject({
      method: body ? 'POST' : 'GET',
      url: base + path,
      headers: { uid },
      payload: body,
    });
    if (r.statusCode >= 500) assert.fail(r.body);
    return r;
  };
  const post = async (uid = 'ally', fields = {}) => {
    const res = await call(uid, '', { ...cargo, ...fields, poster_id: 'forged' });
    assert.equal(res.statusCode, 201, res.body);
    return res.json().id;
  };
  const action = (u, id, verb) => call(u, '/' + id + '/' + verb, {});
  for (const user of ['guest', 'pb']) assert.equal((await call(user, '', cargo)).statusCode, 403);
  assert.deepEqual((await call('ally', '/catalogue')).json().ports, ['Aruba', 'Old Dock']);
  assert.ok((await call('ally', '/catalogue')).json().items.includes('Cannon Ball'));
  const id = await post();
  const row = (await call('bob')).json().rows[0];
  assert.equal(row.poster_id, 'ally');
  assert.equal(Number(row.net), 100.05);
  assert.equal((await action('ally', id, 'claim')).statusCode, 409);
  const race = await Promise.all(['alice', 'bob'].map((u) => action(u, id, 'claim')));
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
  const winner = race.find((r) => r.statusCode === 200).json().carrier_id;
  assert.equal((await call('someone')).json().rows.length, 0);
  for (const verb of ['complete', 'release', 'cancel'])
    assert.equal((await action('ally', id, verb)).statusCode, 409);
  assert.equal((await action(winner, id, 'release')).statusCode, 200);
  let response;
  await pickUp(
    {
      channelId,
      values: [id],
      user: { id: 'bob' },
      deferReply: async () => {},
      editReply: async (msg) => {
        response = msg;
      },
    },
    async (path, uid) => (await call(uid, path.slice('/courier'.length), {})).json(),
    '',
  );
  assert.match(response.content, /Reserved/);
  const other = await Promise.all(Array.from({ length: 5 }, () => post()));
  const claims = await Promise.all(other.map((k) => action('bob', k, 'claim')));
  assert.equal(claims.filter((r) => r.statusCode === 409).length, 1);
  assert.equal((await call('bob')).json().plan.length, 5);
  assert.equal((await action('bob', id, 'complete')).statusCode, 200);
  assert.equal((await action('bob', id, 'complete')).statusCode, 409);
  assert.equal(
    (await action('bob', other[claims.findIndex((r) => r.statusCode === 409)], 'claim')).statusCode,
    200,
  );
  const messages = [],
    board = new Map(),
    channel = {
      guildId: 'g',
      isSendable: () => true,
      send: async (payload) => {
        const id = randomUUID();
        board.set(id, payload);
        return { id };
      },
      messages: {
        edit: async (id, p) => board.set(id, p),
        delete: async (id) => board.delete(id),
        fetch: async ({ message }) => {
          if (!board.has(message)) throw { code: 10008 };
        },
      },
    };
  const client = {
    channels: { fetch: async () => channel },
    users: { fetch: async (uid) => ({ send: async (payload) => messages.push([uid, payload.content]) }) },
  };
  const send = (u, p) => u.send(p);
  await deliverCourierDMs(client, pool, 'g', '', send);
  await deliverCourierDMs(client, pool, 'g', '', send);
  assert.equal(messages.length, 1);
  assert.equal(messages[0][0], 'ally');
  assert.match(messages[0][1], /bob/);
  assert.equal((await call('bob')).json().rows.find((r) => r.id === id).notification, 'sent');
  const sync = () => syncCourierBoard(client, pool, 'g', '', true);
  await sync();
  await sync();
  assert.equal(board.size, 1);
  const cancel = await post('bob');
  await sync();
  assert.equal([...board.values()][0].components.length, 1);
  assert.equal((await action('someone', cancel, 'cancel')).statusCode, 409);
  assert.equal((await action('bob', cancel, 'cancel')).statusCode, 200);
  assert.equal((await action('ally', cancel, 'claim')).statusCode, 409);
  await sync();
  assert.equal([...board.values()][0].components.length, 0);
  board.clear();
  await sync();
  assert.equal(board.size, 1);
  const muted = await post('bob');
  await action('ally', muted, 'claim');
  await action('ally', muted, 'complete');
  await deliverCourierDMs(client, pool, 'g', '', async () => {
    throw Error('suppressed_by_dm_mute');
  });
  assert.equal((await call('ally')).json().rows.find((r) => r.id === muted).notification, 'failed');
  const back = await post('bob');
  await action('ally', back, 'claim');
  await action('ally', back, 'complete');
  await deliverCourierDMs(
    {
      users: {
        fetch: async () => {
          throw { code: 50007 };
        },
      },
    },
    pool,
    'g',
    '',
    send,
  );
  assert.equal((await call('ally')).json().rows.find((r) => r.id === back).notification, 'failed');
});
