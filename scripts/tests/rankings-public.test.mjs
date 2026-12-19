import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import { registerPublicRankings, submissionSchema } from '../../apps/api/src/pbPublicRankings.ts';
import { periodSchema } from '../../apps/api/src/pbRankingPeriod.ts';
import { reviewSchema } from '../../apps/api/src/pbOcrReview.ts';
import { allianceApiAllowed, allianceDashboardPath } from '../../packages/shared/src/allianceAccess.ts';
test('allies can read standings and profiles, never review or reset', () => {
  assert.ok(allianceDashboardPath('/dashboard/rankings'));
  const path = '/v1/wosb/rankings';
  for (const url of [path, path + '/player/ign%3Asaltyball']) {
    assert.ok(allianceApiAllowed(url, 'GET'));
    assert.equal(allianceApiAllowed(url, 'POST'), false);
  }
  for (const admin of ['/ocr', '/reset', '/admin-players', '/submissions', '/merge'])
    for (const method of ['GET', 'POST', 'PUT']) assert.equal(allianceApiAllowed(path + admin, method), false);
});
test('officer queue, privacy veto, region isolation and no automatic publication', async (t) => {
  const db = new PGlite(),
    app = Fastify();
  t.after(async () => {
    await app.close();
    await db.close();
  });
  await db.exec(`CREATE TABLE pb_battles(id uuid primary key,guild_id text,status text,starts_at timestamptz,port_name text,port_key text,attacker text,defender text,team_size int,signup_guild text,created_by text);
 CREATE TABLE pb_aar_images(id uuid primary key,battle_id uuid,guild_id text,position int,bytes bytea,mime text,created_by text);
 CREATE TABLE pb_player_ratings(guild_id text,player_key text,rating text,primary key(guild_id,player_key));
 CREATE TABLE pb_player_guild_overrides(guild_id text,player_key text,guild_tag text,primary key(guild_id,player_key));
 CREATE TABLE bom_ai_routes(feature text CHECK(feature IN ('aar')));`);
  await db.exec(
    await readFile(new URL('../../packages/db/migrations/138_pb_rankings_and_vision.sql', import.meta.url), 'utf8'),
  );
  await db.exec(reviewSchema + periodSchema + submissionSchema);
  const tx = { query: db.query.bind(db), release() {} },
    pool = { ...tx, connect: async () => tx };
  let scans = 0;
  const player = (name) => ({ name, damage: 7500, kd: '1/1' });
  registerPublicRankings(app, {
    pool,
    guild: 'g',
    ensure: async () => {},
    actor: () => 'officer',
    externalTags: async () => ['ABC', 'DEF'],
    refresh: async () => {},
    authorized: async (req, res) => {
      if (req.headers.staff) return true;
      res.code(403).send({});
      return false;
    },
    model: 'test',
    scan: async () => {
      scans++;
      return { isScoreboard: true, left: [player('SaltyBall')], right: [player('Enemy')] };
    },
  });
  const queue = '/v1/wosb/rankings/submissions',
    path = '/v1/public-rankings';
  const call = (url, payload, staff = true) =>
    app.inject({ url, payload, method: payload ? 'POST' : 'GET', headers: staff ? { staff: 'yes' } : {} });
  const board = async (region) => {
    const r = await call(path + '?region=' + region);
    assert.equal(r.statusCode, 200, r.body);
    return r.json().players;
  };
  const image = async (color) =>
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 640, height: 480, channels: 3, background: color } })
        .png()
        .toBuffer()
    ).toString('base64');
  assert.equal((await call(queue, null, false)).statusCode, 403);
  assert.equal((await call(path + '?region=XX')).statusCode, 400);
  const left = 'ABC',
    right = 'DEF',
    port = 'Aruba',
    startsAt = new Date(Date.now() - 3600000).toISOString();
  for (const [region, color] of [
    ['EU', 'red'],
    ['AS', 'blue'],
    ['NA', 'green'],
  ]) {
    const body = {
      left,
      right,
      port,
      startsAt,
      region,
      images: [await image(color), await image(region === 'EU' ? 'yellow' : region === 'AS' ? 'black' : 'purple')],
    };
    const submit = await call(path, body, false);
    assert.equal(submit.statusCode, 202, submit.body);
    assert.equal((await call(path, body, false)).statusCode, 409);
    const items = (await call(queue)).json().items;
    assert.equal(items.length, 1);
    const url = queue + '/' + items[0].id;
    assert.equal((await call(url + '/approve', body, false)).statusCode, 403);
    assert.equal((await call(url + '/approve', body)).statusCode, 400);
    const scan = await call(url + '/scan', {});
    assert.equal(scan.statusCode, 200, scan.body);
    assert.deepEqual(await board(region), []);
    assert.equal((await call(url + '/approve', { ...body, left: 'BOM' })).statusCode, 400);
    const approved = await call(url + '/approve', body);
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal((await call(url + '/approve', body)).statusCode, 409);
    const published = await board(region);
    assert.equal(published.length, 2);
    assert.ok(published.every((p) => p.battles === 1 && !p.player_key && !p.history));
    assert.equal((await db.query('SELECT * FROM pb_ranked_stats')).rows.length, region === 'NA' ? 2 : 0);
  }
  assert.equal(scans, 6);
  await db.exec(`INSERT INTO pb_battles(id,guild_id,status,starts_at) VALUES(gen_random_uuid(),'g','FINISHED',now());
 INSERT INTO pb_aar_player_stats(id,battle_id,guild_id,side,ign,ign_key,player_key)
 SELECT gen_random_uuid(),id,'g','ALLY','SaltyBall','saltyball','123' FROM pb_battles WHERE port_name IS NULL;`);
  assert.deepEqual(
    (await board('NA')).map((p) => p.name),
    ['Enemy'],
  );
  await db.exec("INSERT INTO pb_player_guild_overrides VALUES('g','ign:enemy','BOM')");
  assert.deepEqual(await board('NA'), []);
  const rejected = await call(path, { region: 'AS', left, right, port, startsAt, images: [await image('gray')] });
  assert.equal(rejected.statusCode, 202);
  const item = (await call(queue)).json().items[0];
  assert.equal((await call(queue + '/' + item.id + '/reject', {})).statusCode, 200);
  assert.equal((await call(queue)).json().items.length, 0);
});
