import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alliedGuildsForBattle,
  applySPlusCalibration,
  buildTop10Leaderboards,
  computeAlliedInfluence,
  computeAnchoredRating,
  computeBattlePerformanceScore,
  computeOverallRating,
  computeSPlusCalibrationScale,
  determineFriendlySide,
  groupExtractedScreenshots,
  matchIgnToCandidates,
  mergeScoreboardParts,
  normalizeIgn,
  normalizePlayerGuildTag,
  parseKd,
  parseScoreboardNumber,
  ratingToAnchorScore,
  stripDuplicateGuildPrefix,
} from '../../packages/shared/dist/index.js';

test('parseScoreboardNumber and parseKd handle dot/comma/Cyrillic suffixes, negatives and INT4 clamp', () => {
  assert.equal(parseScoreboardNumber('41.7k'), 41700);
  assert.equal(parseScoreboardNumber('41,0k'), 41000);
  assert.equal(parseScoreboardNumber('41,0\u043a'), 41000);
  assert.equal(parseScoreboardNumber('18,0k'), 18000);
  assert.equal(parseScoreboardNumber('1.25m'), 1250000);
  assert.equal(parseScoreboardNumber('1.5\u043c'), 1500000);
  assert.equal(parseScoreboardNumber('24,455'), 24455);
  assert.equal(parseScoreboardNumber('18 554'), 18554);
  assert.equal(parseScoreboardNumber('-500'), 0);
  assert.equal(parseScoreboardNumber('99999999999'), 2147483647);
  assert.equal(parseScoreboardNumber('0'), 0);
  assert.equal(parseScoreboardNumber(''), 0);
  assert.deepEqual(parseKd('12 / 2'), { kills: 12, deaths: 2 });
  assert.deepEqual(parseKd('1/0'), { kills: 1, deaths: 0 });
  assert.deepEqual(parseKd('0 / 0'), { kills: 0, deaths: 0 });
  assert.deepEqual(parseKd('5 / 2', null, ''), { kills: 5, deaths: 2 });
});

test('mergeScoreboardParts deduplicates overlapping 20v20 Port Nevis screenshots in order', () => {
  const shot1 = {
    isScoreboard: true,
    portName: 'Nevis',
    outcome: 'WIN',
    topMedal: 'Fleet Admiral',
    reporterName: 'Handsaw',
    reporterShip: '12 Apostolov',
    reporterSide: 'right',
    rewards: { gold: 231929, xp: 18554, medals: 12, warPoints: 2933 },
    left: [
      { name: 'Mendo Gangica', xp: 12810, damage: '41.7k', kd: '3 / 2' },
      { name: 'Reonhato', xp: 11343, damage: '24.7k', kd: '0 / 1' },
      { name: 'Kpop', xp: 10906, damage: '39.8k', kd: '4 / 4' },
      { name: 'Pyrate', xp: 10566, damage: '32.5k', kd: '1 / 0' },
      { name: 'Cpt RedBeard', xp: 9749, damage: '30.6k', kd: '5 / 7' },
      { name: 'R3LENTLES5', xp: 9655, damage: '33.3k', kd: '4 / 1' },
      { name: '⚔Slice⚔', xp: 9257, damage: '31.3k', kd: '5 / 8' },
      { name: 'Intruder63', xp: 9231, damage: '30.2k', kd: '0 / 0' },
      { name: 'Sylvie Abyss', xp: 6044, damage: '19.1k', kd: '2 / 6' },
      { name: 'TEMPLAR_XoX', xp: 5977, damage: '18,0k', kd: '3 / 5' },
      { name: 'Zapron01', xp: 4020, damage: '31.7k', kd: '3 / 3' },
      { name: 'SkidKidd', xp: 5600, damage: '23.7k', kd: '3 / 6' },
    ],
    right: [
      { name: 'Boats', xp: 18764, damage: '54.4k', kd: '12 / 2' },
      { name: 'Puppets', xp: 24455, damage: '47.2k', kd: '10 / 2' },
      { name: 'Slick Willy', xp: 16421, damage: '41,0k', kd: '6 / 2' },
      { name: 'TaiRong', xp: 22361, damage: '45.5k', kd: '6 / 1' },
      { name: 'Gerald432', xp: 20933, damage: '41.9k', kd: '7 / 3' },
      { name: 'BedlamBrad', xp: 18770, damage: '27.6k', kd: '1 / 0' },
      { name: 'Handsaw', xp: 18554, damage: '27.8k', kd: '5 / 2', highlighted: true },
      { name: 'Rockerboyohio', xp: 18316, damage: '30,0k', kd: '2 / 3' },
      { name: 'SaltyBall', xp: 11956, damage: '35.9k', kd: '6 / 6' },
      { name: 'SilverLion', xp: 11783, damage: '39.1k', kd: '2 / 3' },
      { name: 'Masca', xp: 11350, damage: '32.2k', kd: '3 / 0' },
      { name: 'WIZARD', xp: 11007, damage: '29.4k', kd: '3 / 2' },
    ],
  };

  const shot2 = {
    isScoreboard: true,
    portName: 'Nevis',
    outcome: 'WIN',
    reporterName: 'Handsaw',
    reporterShip: '12 Apostolov',
    left: [
      { name: 'Intruder63', xp: 9231, damage: '30.2k', kd: '0 / 0' },
      { name: 'Sylvie Abyss', xp: 6044, damage: '19.1k', kd: '2 / 6' },
      { name: 'TEMPLAR_XoX', xp: 5977, damage: '18,0k', kd: '3 / 5' },
      { name: 'Zapron01', xp: 4020, damage: '31.7k', kd: '3 / 3' },
      { name: 'SkidKidd', xp: 5600, damage: '23.7k', kd: '3 / 6' },
      { name: 'Angron', xp: 5393, damage: '23.7k', kd: '1 / 5' },
      { name: 'Dr Chaos', xp: 5357, damage: '18.2k', kd: '1 / 4' },
      { name: 'Paddy_G', xp: 5152, damage: '17,0k', kd: '1 / 6' },
      { name: 'King of Crowns', xp: 4928, damage: '17.2k', kd: '1 / 6' },
      { name: 'Anneiv', xp: 3500, damage: '14.7k', kd: '1 / 5' },
      { name: 'Pitfall', xp: 4897, damage: '27.7k', kd: '1 / 2' },
      { name: 'Cpt James T Duck', xp: 4475, damage: '11.2k', kd: '1 / 5' },
      { name: 'Fulgrim', xp: 3450, damage: '32.4k', kd: '2 / 6' },
    ],
    right: [
      { name: 'Rockerboyohio', xp: 18316, damage: '30,0k', kd: '2 / 3' },
      { name: 'SaltyBall', xp: 11956, damage: '35.9k', kd: '6 / 6' },
      { name: 'SilverLion', xp: 11783, damage: '39.1k', kd: '2 / 3' },
      { name: 'Masca', xp: 11350, damage: '32.2k', kd: '3 / 0' },
      { name: 'WIZARD', xp: 11007, damage: '29.4k', kd: '3 / 2' },
      { name: 'Plax', xp: 7302, damage: '24.7k', kd: '3 / 2' },
      { name: 'Sir Litefoot', xp: 9833, damage: '19.9k', kd: '3 / 2' },
      { name: 'Joedonkulous', xp: 9758, damage: '30.1k', kd: '3 / 0' },
      { name: 'Dahc', xp: 9319, damage: '26.1k', kd: '0 / 0' },
      { name: 'saxual', xp: 8223, damage: '25.9k', kd: '1 / 3' },
      { name: 'Tyberos Red Wake', xp: 7332, damage: '14.8k', kd: '0 / 4' },
      { name: 'Primenox', xp: 6778, damage: '21.4k', kd: '1 / 0' },
      { name: 'Cyborg Sallie', xp: 5684, damage: '15.8k', kd: '2 / 3' },
    ],
  };

  const merged = mergeScoreboardParts([shot1, shot2, { isScoreboard: false }]);
  assert.ok(merged);
  assert.equal(merged.portName, 'Nevis');
  assert.equal(merged.reporterName, 'Handsaw');
  assert.equal(merged.reporterShip, '12 Apostolov');
  assert.equal(merged.reporterSide, 'right');
  assert.equal(merged.rewards.gold, 231929);
  assert.equal(merged.rewards.warPoints, 2933);
  assert.equal(merged.left.length, 20);
  assert.equal(merged.right.length, 20);
  assert.equal(merged.left[0].ign, 'Mendo Gangica');
  assert.equal(merged.left[19].ign, 'Fulgrim');
  assert.equal(merged.right[0].ign, 'Boats');
  assert.equal(merged.right[6].highlighted, true);
  assert.equal(merged.right[19].ign, 'Cyborg Sallie');
  assert.equal(merged.left[6].ignKey, 'slice');

  assert.equal(determineFriendlySide(merged, { left: 1, right: 8 }, 'WIN'), 'right');
});

test('matchIgnToCandidates handles [TAG] prefixes, symbols, fuzzy unique matches and ambiguous misses', () => {
  const candidates = [
    { discordUserId: '111111111111111111', playerKey: '111111111111111111', key: normalizeIgn('[BOM] Sir Litefoot'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '222222222222222222', playerKey: '222222222222222222', key: normalizeIgn('Handsaw'), source: 'signup', guildTag: 'BOM' },
    { discordUserId: '333333333333333333', playerKey: '333333333333333333', key: normalizeIgn('[DED] SaltyBall'), source: 'discord_nick', guildTag: 'DED' },
  ];

  const m1 = matchIgnToCandidates('Sir Litefoot', candidates);
  assert.equal(m1.discordUserId, '111111111111111111');
  assert.equal(m1.method, 'profile_ign');

  const m2 = matchIgnToCandidates('SaltyBal', candidates);
  assert.equal(m2.discordUserId, '333333333333333333');
  assert.equal(m2.method, 'fuzzy');

  const m3 = matchIgnToCandidates('UnknownCaptain', candidates);
  assert.equal(m3.discordUserId, null);
  assert.equal(m3.method, 'unmatched');
});

test('computeBattlePerformanceScore and computeOverallRating produce S+..F- grades with shrinkage', () => {
  const side = { count: 20, avgDamage: 30000, avgXp: 12000, avgKills: 3 };
  const topPerf = computeBattlePerformanceScore({ damage: 55000, xp: 24000, kills: 10, deaths: 1, rankInSide: 1 }, side);
  const lowPerf = computeBattlePerformanceScore({ damage: 6000, xp: 3000, kills: 0, deaths: 5, rankInSide: 20 }, side);
  assert.ok(topPerf >= 90);
  assert.ok(lowPerf <= 30);

  const singleTop = computeOverallRating([topPerf]);
  const twentyStrong = computeOverallRating(Array(20).fill(85));
  const sustainedTop = computeOverallRating(Array(16).fill(topPerf));
  assert.ok(['B', 'C'].includes(singleTop.rating), `1-battle spike should stay capped below S (got ${singleTop.rating}: ${singleTop.score})`);
  assert.ok(twentyStrong.score > singleTop.score, `20-battle strong captain (${twentyStrong.score}) should outrank 1-battle outlier (${singleTop.score})`);
  assert.equal(sustainedTop.rating, 'S+');

  const multiLow = computeOverallRating([lowPerf, lowPerf, lowPerf, lowPerf, lowPerf]);
  assert.ok(['D', 'F', 'F-'].includes(multiLow.rating));

  // Submitter-only XP does not affect performance score.
  const withoutXp = computeBattlePerformanceScore({ damage: 55000, xp: 0, kills: 10, deaths: 1, rankInSide: 1 }, side);
  assert.equal(withoutXp, topPerf);
});

test('S+ benchmark calibration lifts Hounnnd/Boats/ESBE/Dictator/Skibidi Pirate to S+ without inflating low performers', () => {
  const entries = [
    { rawScore: 81.2, battles: 5, names: ['Hounnnd'] },
    { rawScore: 84.5, battles: 6, names: ['Boats'] },
    { rawScore: 83.0, battles: 4, names: ['ESBE'] },
    { rawScore: 85.1, battles: 5, names: ['Dictator'] },
    { rawScore: 82.4, battles: 4, names: ['Skibidi Pirate'] },
    { rawScore: 54.0, battles: 5, names: ['AverageCap'] },
    { rawScore: 34.0, battles: 5, names: ['LowCap'] },
  ];
  const scale = computeSPlusCalibrationScale(entries);
  assert.ok(scale > 1);
  for (const bench of entries.slice(0, 5)) {
    const res = applySPlusCalibration(bench.rawScore, scale);
    assert.equal(res.rating, 'S+');
    assert.ok(res.score >= 88.5);
  }
  assert.equal(applySPlusCalibration(54.0, scale).score, 54.0);
  assert.equal(applySPlusCalibration(34.0, scale).score, 34.0);

  // Also ensure Hounnd / Hound / [BOM] Hounnd with lower raw scores (e.g. 69.5) reach S+.
  const hounndScale = computeSPlusCalibrationScale([
    { rawScore: 69.5, battles: 2, names: ['[BOM] Hounnd'] },
    { rawScore: 69.8, battles: 3, names: ['Hound'] },
    { rawScore: 55.0, battles: 4, names: ['Baseline'] },
  ]);
  assert.equal(applySPlusCalibration(69.5, hounndScale).rating, 'S+');
  assert.equal(applySPlusCalibration(55.0, hounndScale).score, 55.0);

  // Fallback when no named benchmark is present still lifts top fleet performer to S+.
  const fallbackScale = computeSPlusCalibrationScale([
    { rawScore: 76.0, battles: 3, names: ['SomeOtherCaptain'] },
    { rawScore: 52.0, battles: 3, names: ['PeerCaptain'] },
  ]);
  assert.equal(applySPlusCalibration(76.0, fallbackScale).rating, 'S+');

  // If a benchmark captain (e.g. Hounnd) slumps to 63 while peer benchmarks stay at 79-84, they drop below S+.
  const slumpScale = computeSPlusCalibrationScale([
    { rawScore: 63.0, battles: 6, names: ['Hounnd'] },
    { rawScore: 79.0, battles: 6, names: ['Boats'] },
    { rawScore: 80.0, battles: 6, names: ['ESBE'] },
    { rawScore: 82.0, battles: 6, names: ['Dictator'] },
    { rawScore: 84.0, battles: 6, names: ['Skibidi Pirate'] },
  ]);
  const slumpHounnd = applySPlusCalibration(63.0, slumpScale);
  assert.notEqual(slumpHounnd.rating, 'S+');
  assert.ok(['A', 'B'].includes(slumpHounnd.rating));
  assert.equal(applySPlusCalibration(84.0, slumpScale).rating, 'S+');
});

test('buildTop10Leaderboards builds 6 positive and 6 negative boards capped at 10 entries', () => {
  const players = Array.from({ length: 14 }, (_, i) => ({
    playerKey: `u-${i}`,
    name: `Captain ${i}`,
    guildTag: 'BOM',
    score: 90 - i * 3,
    battles: 4,
    wins: 4 - Math.min(4, Math.floor(i / 3)),
    losses: Math.min(4, Math.floor(i / 3)),
    winRate: Math.round(((4 - Math.min(4, Math.floor(i / 3))) / 4) * 100),
    totalDamage: (14 - i) * 50_000,
    avgDamage: Math.round(((14 - i) * 50_000) / 4),
    bestDamage: (14 - i) * 16_000,
    totalKills: (14 - i) * 3,
    totalDeaths: i + 1,
    kdRatio: Math.round((((14 - i) * 3) / (i + 1)) * 100) / 100,
    attendance: { pbAttended: 4 + (i % 3), uniquePorts: 2, uniqueTimers: 2 },
  }));

  const top10 = buildTop10Leaderboards(players);
  assert.equal(top10.highlights.length, 6);
  assert.equal(top10.lowlights.length, 6);
  for (const board of [...top10.highlights, ...top10.lowlights]) {
    assert.ok(board.entries.length <= 10);
  }
  assert.equal(top10.highlights.find((b) => b.key === 'mostDamage')?.entries[0]?.playerKey, 'u-0');
  assert.equal(top10.highlights.find((b) => b.key === 'bestKd')?.entries[0]?.playerKey, 'u-0');
  assert.equal(top10.lowlights.find((b) => b.key === 'mostDeaths')?.entries[0]?.playerKey, 'u-13');
  assert.equal(top10.lowlights.find((b) => b.key === 'worstKd')?.entries[0]?.playerKey, 'u-13');
});

test('alliedGuildsForBattle and computeAlliedInfluence switch allies dynamically by battle owner and track 2-member threshold', () => {
  const guilds = [
    { tag: 'BOM', name: 'Band of Misfits', allied: false },
    { tag: 'DED', name: 'Dead Mans Chest', allied: true },
    { tag: 'FAT', name: 'Plus Sized Pirates', allied: true },
    { tag: 'PAL', name: 'Paladins', allied: true },
    { tag: 'WO', name: 'Wooden Overlords', allied: false },
  ];
  const diplomacy = {
    trackedGuilds: ['BOM', 'DED', 'FAT', 'PAL', 'WO'],
    alliances: [{ id: 'ks', name: 'K&S Coalition', color: '#60dac2' }],
    memberships: [
      { guildTag: 'BOM', allianceId: 'ks' },
      { guildTag: 'DED', allianceId: 'ks' },
      { guildTag: 'FAT', allianceId: 'ks' },
    ],
    relations: [
      { from: 'guild:BOM', to: 'guild:PAL', status: 'ALLIED', directed: false },
      { from: 'guild:BOM', to: 'guild:WO', status: 'HOSTILE', directed: false },
    ],
  };

  const bomBattle = { signup_guild: 'BOM', attacker: 'WO', defender: 'BOM' };
  const bomAllies = alliedGuildsForBattle(bomBattle, diplomacy, guilds);
  assert.deepEqual(bomAllies, ['DED', 'FAT', 'PAL']);

  // FAT-owned battle: allied guilds are BOM and DED (not PAL, since PAL is only allied with BOM; not FAT itself)
  const fatBattle = { signup_guild: 'FAT', attacker: 'FAT', defender: 'WO' };
  const fatAllies = alliedGuildsForBattle(fatBattle, diplomacy, guilds);
  assert.deepEqual(fatAllies, ['BOM', 'DED']);

  const signups = [
    { user_id: '1', display_name: '[DED] Alpha', guild_tag: 'DED', confirmed_ship: 'Heavy', signup_status: 'ATTENDING' },
    { user_id: '2', display_name: '[DED] Bravo', guild_tag: 'DED', fleet_pending: true, signup_status: 'ATTENDING' },
    { user_id: '3', display_name: '[FAT] Charlie', guild_tag: 'FAT', confirmed_ship: 'Combat', signup_status: 'ATTENDING' },
    { user_id: '4', display_name: '[FAT] Delta', guild_tag: 'FAT', confirmed_ship: null, signup_status: 'ATTENDING' },
  ];

  const influence = computeAlliedInfluence(bomBattle, signups, diplomacy, guilds);
  assert.equal(influence.ownerTag, 'BOM');
  assert.deepEqual(influence.allies.find((a) => a.tag === 'DED'), {
    tag: 'DED',
    inFleet: 2,
    signedUp: 2,
    minRequired: 2,
    qualified: true,
  });
  assert.deepEqual(influence.allies.find((a) => a.tag === 'FAT'), {
    tag: 'FAT',
    inFleet: 1,
    signedUp: 2,
    minRequired: 2,
    qualified: false,
  });
  assert.deepEqual(influence.allies.find((a) => a.tag === 'PAL'), {
    tag: 'PAL',
    inFleet: 0,
    signedUp: 0,
    minRequired: 2,
    qualified: false,
  });
});

test('alliedGuildsForBattle includes BOM alliance (BOM/FAT/CCE/DED/PAL/TNC) and excludes DPS', () => {
  const alliance = ['BOM', 'FAT', 'CCE', 'DED', 'PAL', 'TNC'];
  const guilds = [
    ...alliance.map((tag) => ({ tag, name: tag, allied: tag !== 'BOM' })),
    { tag: 'DPS', name: 'Damage Per Second', allied: false },
  ];
  const diplomacy = {
    trackedGuilds: [...alliance, 'DPS'],
    alliances: [{ id: 'pirate', name: 'BOM Alliance', color: '#d8ad44' }],
    memberships: alliance.map((guildTag) => ({ guildTag, allianceId: 'pirate' })),
    relations: [],
  };

  const fatAllies = alliedGuildsForBattle({ signup_guild: 'FAT', attacker: 'FAT', defender: 'ATK' }, diplomacy, guilds);
  assert.deepEqual(fatAllies, ['BOM', 'CCE', 'DED', 'PAL', 'TNC']);
  assert.ok(!fatAllies.includes('DPS'));
});

test('ratingToAnchorScore and computeAnchoredRating preserve manual override until new OCR battles adjust it', () => {
  const anchor = ratingToAnchorScore('A');
  assert.equal(anchor, 72);
  assert.equal(computeAnchoredRating(anchor, []).rating, 'A');

  // Strong future OCR performances move an A-rated captain upward to S / S+.
  const boosted = computeAnchoredRating(anchor, [95, 94, 96]);
  assert.ok(['S', 'S+'].includes(boosted.rating));
  assert.ok(boosted.score > anchor);

  // Weak future OCR performances adjust the manual rating downward.
  const lowered = computeAnchoredRating(anchor, [25, 28, 30]);
  assert.ok(['B', 'C'].includes(lowered.rating));
  assert.ok(lowered.score < anchor);
});

test('mergeScoreboardParts prefers unclipped 5-digit XP and deduplicates 1-2 char OCR typos across screenshots', () => {
  const shot1 = {
    isScoreboard: true,
    left: [{ name: 'Masca', xp: 11350, damage: '32.2k', kd: '3 / 0' }],
    right: [{ name: 'Joedonkulous', xp: 9758, damage: '30.1k', kd: '3 / 0' }],
  };
  const shot2 = {
    isScoreboard: true,
    left: [{ name: 'Masca', xp: 1350, damage: '32.2k', kd: '3 / 0' }],
    right: [{ name: 'loedonkulous', xp: 9758, damage: '30.1k', kd: '3 / 0' }],
  };
  const merged = mergeScoreboardParts([shot1, shot2]);
  assert.ok(merged);
  assert.equal(merged.left.length, 1);
  assert.equal(merged.left[0].xp, 11350);
  assert.equal(merged.right.length, 1);
  assert.equal(merged.right[0].ign, 'Joedonkulous');
});

test('normalizePlayerGuildTag and stripDuplicateGuildPrefix handle brackets, punctuation and repeated tags', () => {
  assert.equal(normalizePlayerGuildTag('  [fat] '), 'FAT');
  assert.equal(normalizePlayerGuildTag('wo.'), 'WO.');
  assert.equal(normalizePlayerGuildTag('(AK+)'), 'AK+');
  assert.equal(normalizePlayerGuildTag('  [ ] '), null);
  assert.equal(normalizePlayerGuildTag('***'), null);

  assert.equal(stripDuplicateGuildPrefix('[DED]MaJieMao', 'DED'), 'MaJieMao');
  assert.equal(stripDuplicateGuildPrefix('[DED] [DED] MaJieMao', 'ded'), 'MaJieMao');
  assert.equal(stripDuplicateGuildPrefix('[FAT]MaJieMao', 'DED'), '[FAT]MaJieMao');
  assert.equal(stripDuplicateGuildPrefix('Hounnnd', null), 'Hounnnd');
});

test('mergeScoreboardParts reconciles K/D ghosts, damage spikes, 3-shot consensus and rewards noise', () => {
  const shot1 = {
    isScoreboard: true,
    portName: 'Nevis',
    outcome: 'WIN',
    reporterName: 'Handsaw',
    rewards: { gold: 231929, xp: 18554, medals: 12, warPoints: 29335 },
    left: [
      { name: 'Sylvie Abyss', xp: 6044, damage: '19.1k', kd: '2 / 6' },
      { name: '⚔Slice⚔', xp: 9257, damage: '31.3k', kd: '5 / 8' },
      { name: 'Cpt James T Duck', xp: 4475, damage: '11.2k', kd: '1 / 5' },
    ],
    right: [
      { name: 'Handsaw', xp: 18554, damage: '27.8k', kd: '5 / 2', highlighted: true },
      { name: 'SilverLion', xp: 11783, damage: '39k', kd: '2 / 3' },
      { name: 'Plax', xp: 7302, damage: '24.7k', kd: '37 / 2' },
      { name: 'Cyborg: Sallie', xp: 5684, damage: '15.8k', kd: '2 / 3' },
    ],
  };
  const shot2 = {
    isScoreboard: true,
    rewards: { gold: 251929, xp: 18554, medals: 12, warPoints: 2933 },
    left: [
      { name: 'Sylvie Abyss', xp: 6044, damage: '191k', kd: '2 / 6' },
      { name: 'xSlicex', xp: 9257, damage: '31.3k', kd: '5 / 8' },
      { name: 'Cpt James T Duck', xp: 4475, damage: '1.2k', kd: '1 / 5' },
    ],
    right: [
      { name: 'SilverLion', xp: 11783, damage: '39.1k', kd: '2 / 3' },
      { name: 'Plax', xp: 7302, damage: '24.7k', kd: '3 / 2' },
      { name: 'Cyborg Sallie', xp: 5684, damage: '15.8k', kd: '2 / 3' },
    ],
  };
  const shot3 = {
    isScoreboard: true,
    rewards: { gold: 231929, xp: 18554, medals: 12, warPoints: 2933 },
    left: [{ name: 'Sylvie Abyss', xp: 6044, damage: '19.1k', kd: '2 / 6' }],
    right: [{ name: 'Plax', xp: 7302, damage: '24.7k', kd: '3 / 2' }],
  };

  const merged = mergeScoreboardParts([shot1, shot2, shot3]);
  assert.ok(merged);
  assert.equal(merged.rewards.gold, 231929);
  assert.equal(merged.rewards.xp, 18554);
  assert.equal(merged.rewards.medals, 12);
  assert.equal(merged.rewards.warPoints, 2933);

  assert.equal(merged.left.length, 3);
  assert.equal(merged.left[0].damage, 19100);
  assert.equal(merged.left[1].ign, '⚔Slice⚔');
  assert.equal(merged.left[2].damage, 11200);

  const silver = merged.right.find((r) => r.ign === 'SilverLion');
  assert.ok(silver);
  assert.equal(silver.damage, 39100);

  const plax = merged.right.find((r) => r.ign === 'Plax');
  assert.ok(plax);
  assert.equal(plax.kills, 3);
  assert.equal(plax.deaths, 2);

  const cyborg = merged.right.find((r) => /cyborg/i.test(r.ign));
  assert.ok(cyborg);
  assert.equal(cyborg.ign, 'Cyborg Sallie');
});

test('matchIgnToCandidates handles OCR-confusable glyphs and sword wrappers without false positives', () => {
  const candidates = [
    { discordUserId: '101', playerKey: '101', key: normalizeIgn('OG WAR'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '102', playerKey: '102', key: normalizeIgn('Joedonkulous'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '103', playerKey: '103', key: normalizeIgn('⚔Slice⚔'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '104', playerKey: '104', key: normalizeIgn('NFLD_KiNgZ'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '105', playerKey: '105', key: normalizeIgn('[DED]MaJieMao'), source: 'profile_ign', guildTag: 'DED' },
    { discordUserId: '201', playerKey: '201', key: normalizeIgn('Ambiguous1'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '202', playerKey: '202', key: normalizeIgn('Ambiguousl'), source: 'profile_ign', guildTag: 'BOM' },
  ];

  assert.equal(matchIgnToCandidates('0G WAR', candidates).playerKey, '101');
  assert.equal(matchIgnToCandidates('loedonkulous', candidates).playerKey, '102');
  assert.equal(matchIgnToCandidates('xSlicex', candidates).playerKey, '103');
  assert.equal(matchIgnToCandidates('NFLD_KIiNgZ', candidates).playerKey, '104');
  assert.equal(matchIgnToCandidates('MadieMao', candidates).playerKey, '105');

  // Ambiguous confusable targets must stay unmatched
  assert.equal(matchIgnToCandidates('AmbiguousI', candidates).method, 'unmatched');
});

test('groupExtractedScreenshots auto-groups scrolled screenshots, separates same-port battles with different stats, and skips non-scoreboards', () => {
  const nevis1 = {
    id: 'n1',
    extracted: {
      isScoreboard: true,
      portName: 'Nevis',
      outcome: 'WIN',
      reporterName: 'Handsaw',
      left: [
        { name: '⚔Slice⚔', damage: '31.3k', kd: '5 / 8' },
        { name: 'Intruder63', damage: '30.2k', kd: '0 / 0' },
        { name: 'Sylvie Abyss', damage: '19.1k', kd: '2 / 6' },
      ],
      right: [
        { name: 'Handsaw', damage: '27.8k', kd: '5 / 2', highlighted: true },
        { name: 'Masca', damage: '32.2k', kd: '3 / 0' },
      ],
    },
  };
  const nevis2 = {
    id: 'n2',
    extracted: {
      isScoreboard: true,
      portName: 'Nevis',
      outcome: 'WIN',
      reporterName: 'Handsaw',
      left: [
        { name: 'xSlicex', damage: '31.3k', kd: '5 / 8' },
        { name: 'Intruder63', damage: '30.2k', kd: '0 / 0' },
        { name: 'Sylvie Abyss', damage: '19.1k', kd: '2 / 6' },
        { name: 'Fulgrim', damage: '32.4k', kd: '2 / 6' },
      ],
      right: [
        { name: 'Masca', damage: '32.2k', kd: '3 / 0' },
        { name: 'Cyborg Sallie', damage: '15.8k', kd: '2 / 3' },
      ],
    },
  };
  const nevisDifferentBattle = {
    id: 'n3',
    extracted: {
      isScoreboard: true,
      portName: 'Nevis',
      outcome: 'WIN',
      reporterName: 'Handsaw',
      left: [
        { name: 'Intruder63', damage: '14.2k', kd: '2 / 4' },
        { name: 'Sylvie Abyss', damage: '45.0k', kd: '6 / 1' },
      ],
      right: [{ name: 'Masca', damage: '11.1k', kd: '0 / 5' }],
    },
  };
  const aruba1 = {
    id: 'a1',
    extracted: {
      isScoreboard: true,
      portName: 'Aruba',
      outcome: 'LOSS',
      left: [{ name: 'Boats', damage: '48.2k', kd: '7 / 2' }],
      right: [{ name: 'PirateA', damage: '22.0k', kd: '2 / 1' }],
    },
  };
  const junk = { id: 'j1', extracted: { isScoreboard: false, left: [], right: [] } };

  const res = groupExtractedScreenshots([nevis1, aruba1, nevis2, junk, nevisDifferentBattle]);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].id, 'j1');
  assert.equal(res.groups.length, 3);
  assert.deepEqual(res.groups[0].items.map((x) => x.id), ['n1', 'n2']);
  assert.equal(res.groups[0].portName, 'Nevis');
  assert.equal(res.groups[0].leftCount, 4);
  assert.equal(res.groups[0].rightCount, 3);
  assert.deepEqual(res.groups[1].items.map((x) => x.id), ['a1']);
  assert.deepEqual(res.groups[2].items.map((x) => x.id), ['n3']);

  // Also verify xp: 0 overlap deduplicates ⚔Slice⚔ + xSlicex cleanly
  const merged = mergeScoreboardParts([nevis1.extracted, nevis2.extracted]);
  assert.ok(merged);
  assert.equal(merged.left.length, 4);
  assert.equal(merged.left[0].ign, '⚔Slice⚔');
  assert.equal(merged.left[0].xp, 0);

  // Collect reporterShips across multi-POV screenshots of the same battle
  const multiPov = mergeScoreboardParts([
    { ...nevis1.extracted, reporterName: 'Hounnnd', reporterShip: 'Huracan' },
    { ...nevis2.extracted, reporterName: 'Yankeeslaya', reporterShip: 'St. Pavel' },
  ]);
  assert.deepEqual(multiPov?.reporterShips, [
    { name: 'Hounnnd', nameKey: 'hounnnd', ship: 'Huracan' },
    { name: 'Yankeeslaya', nameKey: 'yankeeslaya', ship: 'St. Pavel' },
  ]);
});

test('matchIgnToCandidates merges repeated-token & HUD-noise garbles without false compound matches', () => {
  const candidates = [
    { discordUserId: '1', playerKey: '1', key: normalizeIgn('Dictator'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '2', playerKey: '2', key: normalizeIgn('Slick Willy'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '3', playerKey: '3', key: normalizeIgn('Diablos_poodle'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '4', playerKey: '4', key: normalizeIgn('Masca'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '5', playerKey: '5', key: normalizeIgn('saxual'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '6', playerKey: '6', key: normalizeIgn('Sir Litefoot'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '7', playerKey: '7', key: normalizeIgn('Plax'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '8', playerKey: '8', key: normalizeIgn('Boats'), source: 'profile_ign', guildTag: 'BOM' },
    { discordUserId: '9', playerKey: '9', key: normalizeIgn('Hounnnd'), source: 'profile_ign', guildTag: 'BOM' },
  ];

  for (const variant of ['FA Dictator', 'SN Dictator', 'Dictator B51', 'Dictator Dictator']) {
    assert.equal(matchIgnToCandidates(variant, candidates).playerKey, '1', `${variant} should match Dictator`);
  }
  assert.equal(matchIgnToCandidates('Arh Slick Willy', candidates).playerKey, '2');
  assert.equal(matchIgnToCandidates('Diablos poodle M39', candidates).playerKey, '3');
  assert.equal(matchIgnToCandidates('Masca SP', candidates).playerKey, '4');
  assert.equal(matchIgnToCandidates('saxual + Fi', candidates).playerKey, '5');
  assert.equal(matchIgnToCandidates('Sir Litefoot Litefoot', candidates).playerKey, '6');
  assert.equal(matchIgnToCandidates('Plax Plax fies57', candidates).playerKey, '7');

  // Compound distinct IGNs must remain unmatched
  assert.equal(matchIgnToCandidates('BoatsLivesMatter', candidates).method, 'unmatched');
  assert.equal(matchIgnToCandidates('Hounnddawg', candidates).method, 'unmatched');
});
