import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import sharp from 'sharp';
import {
  needsReview,
  reviewMetrics,
  registerOcrReview,
  reviewSchema,
  readState,
  journal,
  protectRows,
  buildDictionary,
  evidence,
  suggestRows,
} from '../../apps/api/src/pbOcrReview.ts';
import { mergeScoreboardParts, matchIgnToCandidates } from '../../packages/shared/src/pbRankingsMath.ts';

test('confirmed roster resolves ties only with compatible guild evidence', () => {
  const candidates = ['a', 'b'].map((playerKey, i) => ({
    key: 'stormborn',
    playerKey,
    discordUserId: playerKey,
    source: 'signup',
    confirmed: i === 1,
    guildTag: i ? 'BOM' : 'DED',
  }));
  assert.equal(matchIgnToCandidates('Stormborn', candidates).playerKey, 'b');
  assert.equal(matchIgnToCandidates('[DED] Stormborn', candidates).playerKey, 'a');
  assert.equal(
    matchIgnToCandidates(
      'Stormborn',
      candidates.map((c) => ({ ...c, confirmed: true })),
    ).method,
    'unmatched',
  );
});
test('independent screenshots vote on spelling, preserve provenance and surface conflicts', () => {
  const row = (name) => ({ name, damage: '50k', kd: '1 / 2', evidence: { agreement: 0.45 } });
  const board = mergeScoreboardParts(
    ['H0unnnd', 'Hounnnd', 'Hounnnd'].map((name) => ({ isScoreboard: true, left: [row(name)] })),
  );
  assert.equal(board.left.length, 1);
  const r = board.left[0];
  assert.equal(r.ign, 'Hounnnd');
  assert.deepEqual(
    r.reads.map((x) => x.imageIndex),
    [0, 1, 2],
  );
  const flags = evidence([...r.reads, { ...r.reads[0], damage: 123, kills: 5 }], [], r, 10).flags;
  for (const f of ['Duplicate row', 'Check K/D', 'Check damage', 'Name disagreement', 'Low name agreement'])
    assert.ok(flags.includes(f), f);
});
test('conflicting aliases and protected rows do not silently change credit', () => {
  const a = { side: 'ALLY', raw_key: 'litef00t', canonical: 'Litefoot', player_key: '1' };
  assert.equal(buildDictionary([a, { ...a, player_key: '2' }]).get('ALLY:litef00t'), null);
  const spelling = { ...a, player_key: 'unlinked:litefoot' };
  for (const entries of [
    [a, spelling],
    [spelling, a],
  ])
    assert.equal(buildDictionary(entries).get('ALLY:litef00t').player_key, '1');
  const prev = {
    side: 'ALLY',
    ign: 'Litefoot',
    ign_key: 'litef00t',
    damage: 45000,
    ocr_verified: { damage: true, ign: true },
    player_key: '1',
    match_method: 'manual_link',
    match_confidence: 1,
  };
  const next = { side: 'ALLY', ignKey: 'litef00t', damage: 1, playerKey: '2' };
  assert.deepEqual(protectRows([next], [prev]), []);
  assert.equal(next.damage, 45000);
  assert.equal(next.playerKey, '1');
  assert.deepEqual(protectRows([], [prev]), ['Litefoot']);
  const known = [{ side: 'ALLY', name: 'Litefoot', player_key: '1', verified: true, n: 2 }];
  const r = { side: 'ALLY', ign: 'Litefo0t', match_method: 'unmatched' };
  assert.equal(suggestRows([r], known)[0].suggestion.player_key, '1');
  assert.equal(suggestRows([r], [...known, { ...known[0], player_key: '2' }])[0].suggestion, null);
});
test('review, crop, rollback, row audits, stale writes and authorization on PostgreSQL', async (t) => {
  const db = new PGlite();
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await db.close();
  });
  await db.exec(`CREATE TABLE pb_battles(id uuid primary key,guild_id text,port_name text,starts_at timestamptz,status text DEFAULT 'FINISHED');
 CREATE TABLE pb_aar_images(id uuid primary key,battle_id uuid,guild_id text,bytes bytea,position int,created_at timestamptz);
 CREATE TABLE pb_player_ratings(guild_id text);CREATE TABLE pb_player_guild_overrides(guild_id text,player_key text);
 CREATE TABLE member_profiles(guild_id text,user_id text,display_name text,captain_name text,username text);
 CREATE TABLE pb_signups(guild_id text,user_id text);
 CREATE TABLE bom_ai_routes(feature text CHECK(feature in ('aar')));`);
  await db.exec(
    await readFile(new URL('../../packages/db/migrations/138_pb_rankings_and_vision.sql', import.meta.url), 'utf8'),
  );
  await db.exec(reviewSchema);
  await db.exec(reviewSchema);
  const battle = randomUUID(),
    id = randomUUID(),
    image = randomUUID();
  const png = await sharp({ create: { width: 100, height: 60, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const proof = {
    raw: 'J0nes',
    flags: ['Low name agreement'],
    crop: {
      image,
      rect: { left: 3, top: 4, width: 60, height: 12 },
      hash: createHash('sha256').update(png).digest('hex'),
    },
  };
  await db.query("INSERT INTO pb_battles VALUES($1,'g','Aruba',now())", [battle]);
  await db.query("INSERT INTO pb_aar_images VALUES($1,$2,'g',$3,0,now())", [image, battle, png]);
  await db.query("INSERT INTO pb_aar_scoreboard_meta(battle_id,guild_id,status,ally_count) VALUES($1,'g','parsed',1)", [
    battle,
  ]);
  await db.query(
    "INSERT INTO pb_aar_player_stats(id,battle_id,guild_id,side,ign,ign_key,player_key,ocr_evidence) VALUES($1,$2,'g','ALLY','J0nes','j0nes','unlinked:j0nes',$3)",
    [id, battle, JSON.stringify(proof)],
  );
  await db.exec("INSERT INTO member_profiles VALUES('g','123','Jones','Jones','jones')");
  const tx = { query: db.query.bind(db), release() {} };
  registerOcrReview(app, {
    pool: { connect: async () => tx },
    guild: 'g',
    actor: () => 'officer',
    access: async (req, res) => {
      if (req.headers.staff) return true;
      res.code(403).send({});
      return false;
    },
    refresh: async () => {},
  });
  const url = '/v1/wosb/rankings/ocr';
  const call = (path = '', payload) =>
    app.inject({ url: url + path, method: payload ? 'POST' : 'GET', payload, headers: { staff: 'yes' } });
  assert.equal((await app.inject({ url: url + '/crop/' + id })).statusCode, 403);
  const crop = await call('/crop/' + id);
  assert.equal(crop.statusCode, 200, crop.body.slice(0, 100));
  assert.equal(crop.headers['content-type'], 'image/png');
  assert.match((await call('/flagged')).json().items[0].reasons.join(' '), /Low name agreement/);
  const { sample } = (await call('/sample')).json();
  assert.equal(sample.id, image);
  assert.equal(sample.rows[0].ign, 'J0nes');
  assert.equal((await call('/sample', { id: image, version: 'stale', ok: true })).statusCode, 409);
  assert.equal((await call('/sample', { id: image, version: sample.version, ok: false })).statusCode, 200);
  assert.match((await call('/flagged')).json().items[0].reasons.join(' '), /Officer requested/);
  assert.equal((await call('/sample', { id: image, version: sample.version, ok: true })).statusCode, 200);
  assert.equal((await call('/flagged')).json().items.length, 0);
  const list = await call('?filter=all');
  assert.equal(list.statusCode, 200, list.body);
  const initial = list.json().items[0];
  const item = {
    battleId: battle,
    id,
    version: initial.version,
    name: 'Jones',

    damage: 42000,
    kills: 0,
    guildTag: 'BOM',
  };
  assert.ok((await call('/correct', { items: [{ ...item, target: '123' }] })).statusCode >= 400);
  const bad = await call('/correct', { items: [item, item] });
  assert.equal(bad.statusCode, 409, bad.body);
  assert.equal((await call()).json().aliases.length, 0);
  const result = await call('/correct', { items: [item], audit: { battleId: battle, expected: 2, duplicates: 0 } });
  assert.equal(result.statusCode, 200, result.body);
  const checked = (await call('?filter=all')).json();
  assert.equal(checked.items[0].ign, 'Jones');
  assert.equal(checked.metrics.fields.ign.correct, 0);
  assert.equal(checked.metrics.fields.kills.correct, 1);
  assert.equal(checked.metrics.counts.missing, 1);
  assert.equal(checked.aliases[0].canonical, 'Jones');
  assert.equal((await call('/correct', { items: [item] })).statusCode, 409);
  const undo = await call('/history', { ids: result.json().ids, mode: 'undo' });
  assert.equal(undo.statusCode, 200, undo.body);
  assert.equal((await call()).json().aliases.length, 0);
  const before = await readState(tx, 'g', battle);
  const after = structuredClone(before);
  after.stats[0].damage = 9800;
  const scan = await journal(tx, 'g', battle, 'user', 'scan', before, after, true);
  assert.equal((await readState(tx, 'g', battle)).stats[0].damage, 0);
  const apply = await call('/history', { ids: [scan], mode: 'apply' });
  assert.equal(apply.statusCode, 200, apply.body);
  assert.equal((await readState(tx, 'g', battle)).stats[0].damage, 9800);
  assert.equal((await call('/history', { ids: [scan], mode: 'undo' })).statusCode, 200);
  assert.deepEqual(await readState(tx, 'g', battle), before);
  const loss = await journal(tx, 'g', battle, 'user', 'scan', before, { ...before, stats: [] }, true);
  assert.equal((await call('/history', { ids: [loss], mode: 'apply' })).statusCode, 409);
  await db.exec('UPDATE pb_aar_player_stats SET kills=10');
  assert.equal((await call('/history', { ids: [loss], mode: 'apply', allowLoss: true })).statusCode, 409);
});

test('partial verification leaves unrelated issues pending and repeated audits count once', () => {
  const r = { flags: ['Check damage', 'Unrecognized'], ocr_verified: { damage: true } };
  assert.equal(needsReview(r), true);
  r.ocr_verified.identity = true;
  assert.equal(needsReview(r), false);
  const audit = (expected) => ({
    battle_id: 'one',
    summary: { rowAudit: { expected, duplicates: 0, detected: 20, missing: expected - 20 } },
  });
  assert.equal(reviewMetrics([audit(22), audit(24)]).counts.missing, 2);
});
