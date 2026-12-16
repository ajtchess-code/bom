import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOcrName, parseOcrRowText } from '../../apps/api/src/pbAarOcr.ts';
import { normalizeIgn, extractIgnGuildTag, matchIgnToCandidates, mergeScoreboardParts } from '../../packages/shared/src/pbRankingsMath.ts';

const player = (name, id, guildTag = null, source = 'profile_ign') =>
  ({ key: normalizeIgn(name), playerKey: id, discordUserId: id, guildTag, source });
const match = (name, ...players) => matchIgnToCandidates(name, players).playerKey;
const merge = (...shots) => mergeScoreboardParts(shots.map(names => ({
  isScoreboard: true, left: names.map(name => ({ name, damage: '41.7k', kd: '3 / 2' })),
}))).left.map(row => row.ign);

for (const [prefix, tag] of [['[BOM]', 'BOM'], ['(DED)', 'DED'], ['【WO.】', 'WO.'], ['[AK+]', 'AK+']]) {
  test('preserves ' + prefix + ' without including it in the player key', () => {
    const row = parseOcrRowText(prefix + ' Soft Paws 12810 41.7k 3 / 2');
    assert.equal(normalizeIgn(row.name), 'softpaws');
    assert.equal(extractIgnGuildTag(row.name), tag);
    assert.equal(row.xp, 12810);
  });
}
test('preserves player digits when K/D is unreadable', () => {
  const row = parseOcrRowText('Captain123 12810 41.7k');
  assert.equal(row.name, 'Captain123');
  assert.equal(row.xp, 12810);
});
test('preserves Unicode and repairs underscore spacing', () => {
  assert.equal(cleanOcrName('Éclair _ 号'), 'Éclair_号');
});
test('exact manual link beats all approximate and profile reads', () => {
  assert.equal(match('B0ats', player('Boats','1'), player('B0ats','2'), player('B0ats','3',null,'manual_link')), '3');
});
test('visual evidence beats unrelated one-letter edit', () => {
  assert.equal(match('L1tef0ot', player('Litefoot','1'), player('L1tef0ox','2')), '1');
});
test('handles split glyphs', () => {
  assert.equal(match('StorrnBorn', player('StormBorn','1')), '1');
  assert.equal(match('VVarbird', player('Warbird','2')), '2');
});
test('ambiguous visual candidates stay unlinked', () => {
  assert.equal(match('L1tef0ot', player('Litefoot','1'), player('L1tefoot','2')), null);
});
test('conflicting guild blocks fuzzy credit', () => {
  assert.equal(match('[DED] H0unnd', player('Hounnd','1','BOM')), null);
});
test('short names require exact evidence', () => {
  assert.equal(match('B0at', player('Boat','1')), null);
});
test('similar players with identical stats remain separate in one screenshot', () => {
  assert.deepEqual(merge(['Boats','Coats']), ['Boats','Coats']);
});
test('a later exact row is reserved before reconciling overlapping shots', () => {
  assert.deepEqual(merge(['Boats'], ['Coats','Boats']), ['Boats','Coats']);
});
test('ambiguous overlap cannot silently absorb another player', () => {
  assert.equal(merge(['Boats','Coats'], ['Goats']).length, 3);
});
test('unique overlap between screenshots still merges', () => {
  assert.equal(merge(['Hounnd'], ['H0unnd']).length, 1);
});

test('a fuzzy name cannot take credit alongside an exact match', async () => {
  const { matchScoreboardSide } = await import('../../packages/shared/src/pbRankingsMath.ts');
  const roster = [player('Hounnd', '1')];
  const resolve = (...names) => matchScoreboardSide(names.map(ign => ({ ign })), roster).map(m => m.playerKey);
  assert.deepEqual(resolve('H0unnd','Hounnd'), [null,'1']);
  assert.deepEqual(resolve('Hounnd','H0unnd'), ['1',null]);
  assert.deepEqual(resolve('H0unnd','Hounmd'), [null,null]);
  assert.deepEqual(resolve('H0unnd'), ['1']);
});

test('scenery and duplicate pass anchors do not widen the name crop or skew the grid', async () => {
  const { alignScoreboardColumns } = await import('../../apps/api/src/pbAarOcr.ts');
  const left = { xpX0: 270, nameX0: 0, medianRowHeight: 29.5, rowYs: [282.75,286,338.5,359,361.5,391,439.25] };
  const right = { xpX0: 691, nameX0: 496, medianRowHeight: 25.25, rowYs: [286,309,338,360,389,413,440,464,490,516,541,567] };
  alignScoreboardColumns(left, right);
  assert.ok(left.nameX0 > 68 && left.nameX0 < 80);
  assert.equal(right.nameX0, 496);
  assert.equal(left.rowYs[0], right.rowYs[0]);
  assert.equal(left.rowYs[1], right.rowYs[0]);
  assert.ok(Math.abs(left.medianRowHeight - 25.25) < 0.2);
});

test('short results and unrelated layouts retain their detected positions', async () => {
  const { alignScoreboardColumns } = await import('../../apps/api/src/pbAarOcr.ts');
  for (const xp of [691, 990]) {
    const left = { xpX0: 270, nameX0: 0, medianRowHeight: 25, rowYs: [282,307,332] };
    const right = { ...left, xpX0: xp };
    const original = structuredClone([left,right]);
    alignScoreboardColumns(left,right);
    assert.deepEqual([left,right], original);
  }
});

test('a clipped initial loses a tie but stronger evidence still wins', async () => {
  const { chooseOcrName } = await import('../../apps/api/src/pbAarOcr.ts');
  assert.equal(chooseOcrName([{ value: 'ragule' }, { value: 'Dragule' }]), 'Dragule');
  assert.equal(chooseOcrName([{ value: 'ragule', weight: 2 }, { value: 'Dragule' }]), 'ragule');
});
