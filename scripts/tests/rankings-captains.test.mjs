import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import {
  periodSchema,
  mergeCaptains,
  registerRankingReset,
  ratingTransaction,
} from '../../apps/api/src/pbRankingPeriod.ts';
import { likelyPairs, reviewSchema } from '../../apps/api/src/pbOcrReview.ts';
import { parseVisionJson } from '../../apps/api/src/pbAarVision.ts';
import {
  captainKey,
  rankingPoints,
  mergeScoreboardParts,
  buildTop10Leaderboards,
} from '../../packages/shared/src/pbRankingsMath.ts';

test('participation matters even against a perfect single battle', () => {
  assert.equal(rankingPoints([]), 0);
  assert.equal(rankingPoints([100]), 9.09);
  assert.equal(rankingPoints(Array(50).fill(55)), 45.83);
  assert.ok(rankingPoints(Array(20).fill(80)) > rankingPoints(Array(50).fill(55)));
  const boards = buildTop10Leaderboards([{ name: 'SaltyBall', battles: 1, avgDamage: 100000 }]);
  assert.ok(boards.highlights.find((b) => b.subtitle.includes('5+ PBs')).entries.length === 0);
});

test('reject invalid AI classifications and flag missing numbers for review', () => {
  assert.throws(() => parseVisionJson('{"isScoreboard":"false"}'));
  assert.throws(() => parseVisionJson('{"isScoreboard":true,"left":[],"right":[]}'));
  const rows = parseVisionJson(
    JSON.stringify({
      isScoreboard: true,
      left: [{ name: 'SaltyBall' }, { name: 'Salty_Ball', damage: '5,678', kd: '2/1' }],
      right: [],
    }),
  );
  assert.deepEqual(
    rows.left.map((r) => r.evidence.uncertainKd),
    [true, false],
  );
  assert.deepEqual(
    rows.left.map((r) => r.evidence.uncertainDamage),
    [true, false],
  );
  const merged = mergeScoreboardParts([rows, rows]);
  assert.equal(merged.left.length, 2);
  assert.notEqual(merged.left[0].ignKey, merged.left[1].ignKey);
});

test('name identity, chained merges, shared battles, stale resets and archive retention', async (t) => {
  const db = new PGlite(),
    app = Fastify();
  t.after(async () => {
    await app.close();
    await db.close();
  });
  await db.exec(`CREATE TABLE pb_battles(id uuid primary key,guild_id text,status text,starts_at timestamptz);
 CREATE TABLE pb_aar_images(id uuid primary key,battle_id uuid,bytes bytea);
 CREATE TABLE pb_player_ratings(guild_id text,player_key text,rating text,primary key(guild_id,player_key));
 CREATE TABLE pb_player_guild_overrides(guild_id text,player_key text,guild_tag text,primary key(guild_id,player_key));
 CREATE TABLE bom_ai_routes(feature text CHECK(feature in ('aar')));`);
  await db.exec(
    await readFile(new URL('../../packages/db/migrations/138_pb_rankings_and_vision.sql', import.meta.url), 'utf8'),
  );
  await db.exec(reviewSchema);
  await db.exec(periodSchema);
  await db.exec(periodSchema);
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  for (const name of ['SaltyBall', '  [BOM] SaltyBall ', 'Salty_Ball', 'OG WARツ', 'O.G. Kush']) {
    assert.equal((await rows('SELECT pb_captain_key($1) k', [name]))[0].k, captainKey(name));
  }
  const tx = { query: db.query.bind(db), release() {} };
  const pool = { ...tx, connect: async () => tx };
  async function battle(past = true) {
    const id = randomUUID();
    await rows("INSERT INTO pb_battles VALUES($1,'g','FINISHED',now()+$2::interval)", [id, past ? '-1 day' : '1 hour']);
    return id;
  }
  const add = (b, name, damage, side = 'ALLY', account = '123') =>
    rows(
      `INSERT INTO pb_aar_player_stats(id,guild_id,battle_id,side,ign,ign_key,player_key,discord_user_id,damage)
 VALUES($1,'g',$2,$3,$4,$4,$5,$5,$6)`,
      [randomUUID(), b, side, name, account, damage],
    );
  const a = await battle(),
    b = await battle(),
    c = await battle();
  await add(a, 'SaltyBall', 100);
  await add(b, '[FAT] saltyball', 150, 'ENEMY', '456');
  await add(a, 'SaltBall', 900);
  await add(c, 'SaltBall', 50);
  await add(b, 'Salty_Ball', 1000);
  await rows("INSERT INTO pb_aar_images VALUES($1,$2,'proof')", [randomUUID(), a]);
  const stats = () =>
    rows('SELECT player_key,count(*)::int battles,sum(damage)::int damage FROM pb_ranked_stats GROUP BY player_key');
  assert.equal((await stats()).length, 3);
  assert.equal((await stats()).find((r) => r.player_key === 'ign:saltyball').damage, 250);
  await db.exec(`INSERT INTO pb_player_ratings(guild_id,player_key,rating,source) VALUES ('g','ign:saltyball','A','manual'),('g','ign:saltball','B','auto'),('other','ign:saltyball','A','manual'),('g','123','F','legacy');
 INSERT INTO pb_player_guild_overrides VALUES('g','ign:saltball','BOM');`);
  const merge = (s, d) => ratingTransaction(pool, 'g', (tx) => mergeCaptains(tx, 'g', s, d, 'officer'));
  assert.equal(await merge('ign:salty_ball', 'ign:saltball'), true);
  assert.equal(await merge('ign:saltball', 'ign:saltyball'), true);
  assert.equal(await merge('ign:saltyball', 'ign:saltball'), false);
  assert.deepEqual(await stats(), [{ player_key: 'ign:saltyball', battles: 3, damage: 300 }]);
  assert.equal(
    (await rows("SELECT rating FROM pb_player_ratings WHERE player_key='ign:saltyball' AND guild_id='g'"))[0].rating,
    'A',
  );
  registerRankingReset(app, {
    pool,
    guildId: 'g',
    ensure: async () => {},
    requireAdmin: async (req, res) => {
      if (req.headers.admin) return true;
      res.code(403).send({});
      return false;
    },
    userId: () => 'admin',
    notify: () => {},
  });
  const url = '/v1/wosb/rankings/reset',
    headers = { admin: '1' };
  assert.equal((await app.inject({ url })).statusCode, 403);
  const preview = (await app.inject({ url, headers })).json();
  const reset = (confirmation = 'RESET RANKINGS') =>
    app.inject({ url, method: 'POST', headers, payload: { preview, confirmation } });
  assert.equal((await reset('no')).statusCode, 400);
  const done = await reset();
  assert.equal(done.statusCode, 200, done.body);
  assert.equal((await reset()).statusCode, 409);
  assert.deepEqual(await stats(), []);
  assert.deepEqual(await rows('SELECT guild_id FROM pb_player_ratings'), [{ guild_id: 'other' }]);
  assert.equal((await rows('SELECT * FROM pb_aar_player_stats')).length, 5);
  assert.equal((await rows("SELECT encode(bytes,'escape') bytes FROM pb_aar_images"))[0].bytes, 'proof');
  await db.exec("UPDATE pb_battles SET starts_at=now()+interval '1 day'");
  await add(await battle(), 'SaltyBall', 200);
  await add(await battle(false), 'Salty_Ball', 450);
  assert.deepEqual(await stats(), [{ player_key: 'ign:saltyball', battles: 1, damage: 450 }]);
  assert.equal((await rows('SELECT player_key FROM pb_player_guild_overrides'))[0].player_key, 'ign:saltyball');
});

test('possible spelling variants require review and respect distinct names', () => {
  const rows = ['SaltyBall', 'SatlyieBall', 'Other'].map((name) => ({ name, player_key: captainKey(name), n: 1 }));
  assert.equal(likelyPairs(rows).length, 1);
  assert.equal(likelyPairs(rows, [['ign:satlyieball', 'ign:saltyball']]).length, 0);
});
