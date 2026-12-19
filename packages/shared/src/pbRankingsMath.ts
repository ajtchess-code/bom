export const LETTER_RATINGS = ['S+', 'S', 'A', 'B', 'C', 'D', 'F', 'F-'] as const;
export type LetterRating = (typeof LETTER_RATINGS)[number];

export type ScoreboardEvidence = {
  rect?: {left:number;top:number;width:number;height:number};
  agreement?: number;
  alternatives?: string[];
  uncertainDamage?: boolean;
  uncertainKd?: boolean;
};
export type ScoreboardRead = ScoreboardEvidence & {
  imageIndex: number; name: string; damage: number; kills: number; deaths: number;
};
export type ExtractedScoreboardPlayer = {
  evidence?: ScoreboardEvidence;
  name: string;
  xp?: number | string;
  damage: number | string;
  kills?: number | string;
  deaths?: number | string;
  kd?: string;
  highlighted?: boolean;
};

export type ExtractedScreenshot = {
  isScoreboard: boolean;
  portName?: string | null;
  outcome?: 'WIN' | 'LOSS' | 'DRAW' | string | null;
  topMedal?: string | null;
  reporterName?: string | null;
  reporterShip?: string | null;
  reporterSide?: 'left' | 'right' | null;
  rewards?: {
    gold?: number | string | null;
    xp?: number | string | null;
    medals?: number | string | null;
    warPoints?: number | string | null;
  } | null;
  left?: ExtractedScoreboardPlayer[];
  right?: ExtractedScoreboardPlayer[];
};

export type MergedScoreboardPlayer = {
  reads?: ScoreboardRead[];
  ign: string;
  ignKey: string;
  rankInSide: number;
  xp: number;
  damage: number;
  kills: number;
  deaths: number;
  highlighted: boolean;
};

export type MergedScoreboard = {
  portName: string | null;
  outcome: 'WIN' | 'LOSS' | 'DRAW' | null;
  topMedal: string | null;
  reporterName: string | null;
  reporterShip: string | null;
  reporterSide: 'left' | 'right' | null;
  reporterShips?: Array<{ name: string; nameKey: string; ship: string }>;
  rewards: {
    gold: number | null;
    xp: number | null;
    medals: number | null;
    warPoints: number | null;
  };
  left: MergedScoreboardPlayer[];
  right: MergedScoreboardPlayer[];
};

const TAG_PREFIX = /^\s*[\[(【]\s*([A-Za-z0-9_.+-]{2,8})\s*[\])】]\s*/;

export function captainKey(name:string){
  return 'ign:'+name.normalize('NFKC').trim().replace(/^(?:\[|\(|【)[A-Za-z0-9_.+-]{2,8}(?:\]|\)|】)\s*(?=.)/u,'').replace(/\s+/gu,' ').toLowerCase();
}

export function cleanIgnDisplay(name: unknown): string {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

/** Extract any leading guild tag like `[BOM]` or `(DED)` from an in-game name if present. */
export function extractIgnGuildTag(name: unknown): string | null {
  const m = String(name ?? '').match(TAG_PREFIX);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Canonical comparison key for an in-game name: strips leading [TAG] prefixes, NFKD-normalizes,
 * removes decorative non-alphanumeric glyphs (e.g. `⚔Slice⚔` -> `slice`), and lowercases.
 * Falls back to stripped lowercase non-whitespace if no ASCII/Unicode letters/digits exist.
 */
export function normalizeIgn(name: unknown): string {
  const withoutTag = String(name ?? '')
    .replace(TAG_PREFIX, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
  const alnum = withoutTag.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (alnum) return alnum;
  return withoutTag.toLowerCase().replace(/\s+/g, '');
}

const INT4_MAX = 2_147_483_647;
const clampInt4 = (n: number) => Math.min(INT4_MAX, Math.max(0, Math.round(n)));

/**
 * Parse scoreboard numeric formats such as `41.7k`, `41,0k`, `41,0к`, `18,0k`, `1.25m`, `24,455`, `18 554`, `12810`.
 */
export function parseScoreboardNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? clampInt4(raw) : 0;
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s || s.startsWith('-')) return 0;
  s = s.replace(/\s+/g, '');

  // Support both Latin ('k'/'m') and Russian Cyrillic ('к'/'м') suffixes.
  let mult = 1;
  if (s.endsWith('k') || s.endsWith('\u043a')) {
    mult = 1000;
    s = s.slice(0, -1);
  } else if (s.endsWith('m') || s.endsWith('\u043c')) {
    mult = 1_000_000;
    s = s.slice(0, -1);
  }

  // Strip stray non-numeric characters except '.' and ','
  s = s.replace(/[^0-9.,]/g, '');
  if (!s) return 0;

  if (mult > 1) {
    // Handle both thousands comma and decimal dot (e.g. "1,234.5") vs EU decimal comma ("41,0").
    const normalized = s.includes('.') && s.includes(',') ? s.replace(/,/g, '') : s.replace(/,/g, '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? clampInt4(n * mult) : 0;
  }

  // Without k/m suffix: treat comma/dot followed by exactly 3 digits as thousands separator (e.g. "24,455").
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    const n = Number(s.replace(/[.,]/g, ''));
    return Number.isFinite(n) ? clampInt4(n) : 0;
  }
  const n = Number(s.includes('.') && s.includes(',') ? s.replace(/,/g, '') : s.replace(/,/g, ''));
  return Number.isFinite(n) ? clampInt4(n) : 0;
}

const hasStatValue = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';

export function parseKd(raw: unknown, killsRaw?: unknown, deathsRaw?: unknown): { kills: number; deaths: number } {
  if (hasStatValue(killsRaw) && hasStatValue(deathsRaw)) {
    const k = Number(killsRaw);
    const d = Number(deathsRaw);
    if (Number.isFinite(k) && Number.isFinite(d)) {
      return { kills: clampInt4(k), deaths: clampInt4(d) };
    }
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as any;
    if (hasStatValue(obj.kills) && hasStatValue(obj.deaths)) {
      const k = Number(obj.kills);
      const d = Number(obj.deaths);
      if (Number.isFinite(k) && Number.isFinite(d)) {
        return { kills: clampInt4(k), deaths: clampInt4(d) };
      }
    }
  }
  const s = String(raw ?? '').trim();
  const m = /(\d+)\s*[/|\\-]\s*(\d+)/.exec(s);
  if (m) {
    return { kills: clampInt4(Number(m[1])), deaths: clampInt4(Number(m[2])) };
  }
  return { kills: 0, deaths: 0 };
}

function normalizeOutcome(raw: unknown): 'WIN' | 'LOSS' | 'DRAW' | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  if (s === 'WIN' || s.includes('VICTORY') || s.includes('ПОБЕД')) return 'WIN';
  if (s === 'LOSS' || s.includes('DEFEAT') || s.includes('ПОРАЖ')) return 'LOSS';
  if (s === 'DRAW') return 'DRAW';
  return null;
}

function coerceOptionalInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = parseScoreboardNumber(raw);
  return n > 0 ? n : 0;
}

function ocrConfusableKey(key: string): string {
  return key.replace(/0/g, 'o').replace(/[1lj]/g, 'i');
}

function reconcileXp(a: number, b: number): number {
  if (!a) return b;
  if (!b) return a;
  if (a === b) return a;
  const sa = String(a), sb = String(b);
  // If OCR clipped a leading digit on one screenshot ("1350" vs "11350"), keep the unclipped number.
  if (sb.length > sa.length && sb.endsWith(sa) && b <= 100_000) return b;
  if (sa.length > sb.length && sa.endsWith(sb) && a <= 100_000) return a;
  return Math.max(a, b);
}

function pickModeNumber(values: number[]): number | null {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let bestVal: number | null = null;
  let bestCount = 0;
  for (const [val, cnt] of counts) {
    if (cnt > bestCount) {
      bestVal = val;
      bestCount = cnt;
    }
  }
  return bestCount >= 2 ? bestVal : null;
}

function reconcileDamagePair(a: number, b: number): number {
  if (!a) return b;
  if (!b) return a;
  if (a === b) return a;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  // Missing decimal point spike ("191k" vs "19.1k" -> hi === lo * 10) or absurd spike
  if (hi === lo * 10 || (hi > 250_000 && lo <= 150_000)) return lo;
  // Clipped leading digit ("1.2k" -> 1200 vs "11.2k" -> 11200)
  if (hi <= 300_000 && String(Math.round(hi / 100)).endsWith(String(Math.round(lo / 100)))) return hi;
  // Prefer tenths-precise damage ("39.1k" = 39100) over truncated whole-k ("39k" = 39000)
  if (Math.abs(a - b) < 1000) {
    if (a % 1000 === 0 && b % 1000 !== 0) return b;
    if (b % 1000 === 0 && a % 1000 !== 0) return a;
  }
  // Prefer the first valid sighting rather than blindly taking Math.max
  return a;
}

function reconcileDamageList(values: number[]): number {
  const pos = values.filter((v) => v > 0);
  if (!pos.length) return 0;
  const mode = pickModeNumber(pos);
  if (mode !== null) return mode;
  let cur = pos[0];
  for (let i = 1; i < pos.length; i++) cur = reconcileDamagePair(cur, pos[i]);
  return cur;
}

function reconcileKdPair(a: { kills: number; deaths: number }, b: { kills: number; deaths: number }) {
  const aZero = a.kills === 0 && a.deaths === 0;
  const bZero = b.kills === 0 && b.deaths === 0;
  if (aZero && !bZero && b.kills <= 25 && b.deaths <= 25) return b;
  if (bZero && !aZero && a.kills <= 25 && a.deaths <= 25) return a;
  if (a.kills > 25 && b.kills <= 25) return b;
  if (b.kills > 25 && a.kills <= 25) return a;
  if (a.deaths > 25 && b.deaths <= 25) return b;
  if (b.deaths > 25 && a.deaths <= 25) return a;
  return a;
}

function reconcileKdList(values: Array<{ kills: number; deaths: number }>): { kills: number; deaths: number } {
  if (!values.length) return { kills: 0, deaths: 0 };
  const counts = new Map<string, { v: { kills: number; deaths: number }; count: number }>();
  for (const v of values) {
    const k = `${v.kills}:${v.deaths}`;
    const cur = counts.get(k);
    if (cur) cur.count += 1;
    else counts.set(k, { v, count: 1 });
  }
  let best: { v: { kills: number; deaths: number }; count: number } | null = null;
  for (const c of counts.values()) {
    if (!best || c.count > best.count) best = c;
  }
  if (best && best.count >= 2) return best.v;
  let cur = values[0];
  for (let i = 1; i < values.length; i++) cur = reconcileKdPair(cur, values[i]);
  return cur;
}

function pickBetterDisplayName(prevIgn: string, nextIgn: string, prevXp: number, nextXp: number, mergedXp: number): boolean {
  const prevCleanPunct = !/[:;|]/.test(prevIgn);
  const nextCleanPunct = !/[:;|]/.test(nextIgn);
  if (nextCleanPunct && !prevCleanPunct) return true;
  if (prevCleanPunct && !nextCleanPunct) return false;

  if (nextXp > prevXp && mergedXp === nextXp && String(nextXp).endsWith(String(prevXp))) return true;

  const prevHasUnderscore = prevIgn.includes('_');
  const nextHasUnderscore = nextIgn.includes('_');
  if (nextHasUnderscore && !prevHasUnderscore) return true;
  if (prevHasUnderscore && !nextHasUnderscore) return false;

  // Prefer leading uppercase/digit over lowercase 'l' OCR confusion ("Joedonkulous" over "loedonkulous")
  if (/^[l]/.test(prevIgn) && /^[A-Z0-9]/.test(nextIgn) && ocrConfusableKey(normalizeIgn(prevIgn)) === ocrConfusableKey(normalizeIgn(nextIgn))) {
    return true;
  }

  return nextIgn.length >= prevIgn.length && !/^[^A-Za-z0-9]/.test(nextIgn) && (nextIgn.length > prevIgn.length || (/^[A-Z0-9]/.test(nextIgn) && !/^[A-Z0-9]/.test(prevIgn)));
}

function mergeColumn(
  lists: ExtractedScoreboardPlayer[][],
  reporterNameKey: string | null,
): MergedScoreboardPlayer[] {
  const merged: Array<
    MergedScoreboardPlayer & { dmgSightings: number[]; kdSightings: Array<{ kills: number; deaths: number }> }
  > = [];
  const byKey = new Map<string, number>();

  for (const [imageIndex,list] of lists.entries()) {
    // A fuzzy overlap must come from another screenshot. Reserve exact
    // rows up front so an earlier near-match cannot steal a later one.
    const priorCount = merged.length;
    const reserved = new Set(list.map(row => byKey.get(captainKey(row?.name??""))));
    for (const raw of list) {
      const ign = cleanIgnDisplay(raw?.name);
      const ignKey = normalizeIgn(ign);
      if (!ign || !ignKey) continue;

      const xp = parseScoreboardNumber(raw.xp ?? 0);
      const damage = parseScoreboardNumber(raw.damage);
      const { kills, deaths } = parseKd(raw.kd, raw.kills, raw.deaths);
      const highlighted = Boolean(raw.highlighted) || (reporterNameKey !== null && ignKey === reporterNameKey);

      const read = { ...raw.evidence, imageIndex, name: ign, damage, kills, deaths };
      let existingIdx = byKey.get(captainKey(ign));
      if (existingIdx === undefined && ignKey.length >= 4) {
        // Near-match overlap reconciliation across screenshots when stats strongly agree.
        const confusable = ocrConfusableKey(ignKey);
        for (let i = 0; i < priorCount; i++) {
          if (reserved.has(i)) continue;
          const prev = merged[i];
          const maxDist = Math.max(ignKey.length, prev.ignKey.length) >= 5 ? 2 : 1;
          const xpMatch = prev.xp > 0 && xp > 0 && (prev.xp === xp || String(prev.xp).endsWith(String(xp)) || String(xp).endsWith(String(prev.xp)));
          const dmgMatch = prev.damage > 0 && prev.damage === damage;
          const kdMatch = prev.kills === kills && prev.deaths === deaths && (kills > 0 || deaths > 0 || dmgMatch);
          const statHits = Number(xpMatch) + Number(dmgMatch) + Number(kdMatch);
          const allExact = damage > 0 && dmgMatch && prev.kills === kills && prev.deaths === deaths && (prev.xp === 0 || xp === 0 || prev.xp === xp);
          const minLen = Math.min(ignKey.length, prev.ignKey.length);
          if (
            (statHits >= 2 && (levenshtein(ignKey, prev.ignKey) <= maxDist || ocrConfusableKey(prev.ignKey) === confusable)) ||
            (allExact && minLen >= 4 && (ignKey.includes(prev.ignKey) || prev.ignKey.includes(ignKey)))
          ) {
            if (existingIdx !== undefined) {
              existingIdx = undefined;
              break;
            }
            existingIdx = i;
          }
        }
      }
      if (existingIdx !== undefined) {
        reserved.add(existingIdx);
        const prev = merged[existingIdx];
        const nextXp = reconcileXp(prev.xp, xp);
        const keepNewName = pickBetterDisplayName(prev.ign, ign, prev.xp, xp, nextXp);
        const chosenIgn = keepNewName ? ign : prev.ign;
        const chosenKey = keepNewName ? ignKey : prev.ignKey;
        byKey.set(captainKey(ign), existingIdx);
        prev.dmgSightings.push(damage);
        prev.kdSightings.push({ kills, deaths });
        const bestKd = reconcileKdList(prev.kdSightings);
        merged[existingIdx] = {
          reads: [...(prev.reads ?? []), read],
          ign: chosenIgn,
          ignKey: chosenKey,
          rankInSide: prev.rankInSide,
          xp: nextXp,
          damage: reconcileDamageList(prev.dmgSightings),
          kills: bestKd.kills,
          deaths: bestKd.deaths,
          highlighted: prev.highlighted || highlighted,
          dmgSightings: prev.dmgSightings,
          kdSightings: prev.kdSightings,
        };
      } else {
        byKey.set(captainKey(ign), merged.length);
        merged.push({
          reads: [read],
          ign,
          ignKey,
          rankInSide: merged.length + 1,
          xp,
          damage,
          kills,
          deaths,
          highlighted,
          dmgSightings: [damage],
          kdSightings: [{ kills, deaths }],
        });
      }
    }
  }
  // The storage key must also distinguish names that differ by punctuation.
  const counts = new Map<string, number>();
  for (const row of merged) counts.set(row.ignKey, (counts.get(row.ignKey) ?? 0) + 1);
  return merged.map(({ dmgSightings: _d, kdSightings: _k, ...row }) => {
    // One vote per screenshot. Never let a doubled row create its own majority.
    const seen = new Set<number>();
    const names = new Map<string, ScoreboardRead[]>();
    for (const r of row.reads ?? []) {
      if (seen.has(r.imageIndex)) continue;
      seen.add(r.imageIndex);
      const key = normalizeIgn(r.name);
      names.set(key, [...(names.get(key) ?? []), r]);
    }
    for (const [key, votes] of names) {
      if (votes.length >= 2 && votes.length * 2 > seen.size && key !== row.ignKey) {
        row.ign = votes.sort((a,b) => (b.agreement ?? 0) - (a.agreement ?? 0))[0].name;
        row.ignKey = key;
      }
    }
    if ((counts.get(row.ignKey) ?? 0) > 1) row.ignKey = captainKey(row.ign);
    return row;
  });
}

function reconcileRewardNumbers(
  values: Array<number | null>,
  opts: { preferMatch?: number | null; stripTrailingNoise?: boolean } = {},
): number | null {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
  if (!nums.length) return values.find((v) => v !== null) ?? null;
  if (opts.preferMatch && nums.includes(opts.preferMatch)) return opts.preferMatch;
  const mode = pickModeNumber(nums);
  if (mode !== null) return mode;
  if (opts.stripTrailingNoise) {
    // Prefer a 4-digit warPoints value when another shot appended a 5th edge-emblem digit (e.g. 2933 vs 29335)
    const strings = nums.map((n) => String(n));
    const cleanPrefix = nums.find((n) => {
      const s = String(n);
      return s.length === 4 && strings.some((o) => o.length === 5 && o.startsWith(s));
    });
    if (cleanPrefix !== undefined) return cleanPrefix;
  }
  return nums[0];
}

/**
 * Merge 1..N ordered scoreboard screenshots from the same battle into deduplicated left & right columns.
 * Overlapping rows from scrolled screenshots are deduplicated by `normalizeIgn` while preserving row order.
 */
export function mergeScoreboardParts(parts: ExtractedScreenshot[]): MergedScoreboard | null {
  const boards = parts.filter((p) => p && p.isScoreboard);
  if (!boards.length) return null;

  let portName: string | null = null;
  let outcome: 'WIN' | 'LOSS' | 'DRAW' | null = null;
  let topMedal: string | null = null;
  let reporterName: string | null = null;
  let reporterShip: string | null = null;
  let reporterSide: 'left' | 'right' | null = null;
  const goldVals: Array<number | null> = [];
  const xpVals: Array<number | null> = [];
  const medalVals: Array<number | null> = [];
  const wpVals: Array<number | null> = [];
  const reporterShipsMap = new Map<string, { name: string; nameKey: string; ship: string }>();

  for (const p of boards) {
    if (!portName && p.portName) portName = cleanIgnDisplay(p.portName) || null;
    if (!outcome && p.outcome) outcome = normalizeOutcome(p.outcome);
    if (!topMedal && p.topMedal) topMedal = cleanIgnDisplay(p.topMedal) || null;
    if (!reporterName && p.reporterName) reporterName = cleanIgnDisplay(p.reporterName) || null;
    if (!reporterShip && p.reporterShip) reporterShip = cleanIgnDisplay(p.reporterShip) || null;
    const rn = cleanIgnDisplay(p.reporterName);
    const rs = cleanIgnDisplay(p.reporterShip);
    const rk = rn ? normalizeIgn(rn) : '';
    if (rk && rs && !reporterShipsMap.has(rk)) {
      reporterShipsMap.set(rk, { name: rn, nameKey: rk, ship: rs });
    }
    if (!reporterSide && (p.reporterSide === 'left' || p.reporterSide === 'right')) reporterSide = p.reporterSide;
    if (p.rewards?.gold != null) goldVals.push(coerceOptionalInt(p.rewards.gold));
    if (p.rewards?.xp != null) xpVals.push(coerceOptionalInt(p.rewards.xp));
    if (p.rewards?.medals != null) medalVals.push(coerceOptionalInt(p.rewards.medals));
    if (p.rewards?.warPoints != null) wpVals.push(coerceOptionalInt(p.rewards.warPoints));
  }

  const reporterKey = reporterName ? normalizeIgn(reporterName) : null;
  const left = mergeColumn(
    boards.map((b) => (Array.isArray(b.left) ? b.left : [])),
    reporterKey,
  );
  const right = mergeColumn(
    boards.map((b) => (Array.isArray(b.right) ? b.right : [])),
    reporterKey,
  );

  if (!reporterSide && reporterKey) {
    if (left.some((r) => r.ignKey === reporterKey)) reporterSide = 'left';
    else if (right.some((r) => r.ignKey === reporterKey)) reporterSide = 'right';
  }
  if (!reporterSide) {
    if (left.some((r) => r.highlighted) && !right.some((r) => r.highlighted)) reporterSide = 'left';
    else if (right.some((r) => r.highlighted) && !left.some((r) => r.highlighted)) reporterSide = 'right';
  }

  const reporterRow = [...left, ...right].find((r) => r.highlighted || (reporterKey !== null && r.ignKey === reporterKey));
  const gold = reconcileRewardNumbers(goldVals);
  const xp = reconcileRewardNumbers(xpVals, { preferMatch: reporterRow?.xp ?? null });
  const medals = reconcileRewardNumbers(medalVals);
  const warPoints = reconcileRewardNumbers(wpVals, { stripTrailingNoise: true });

  return {
    portName,
    outcome,
    topMedal,
    reporterName,
    reporterShip,
    reporterSide,
    reporterShips: [...reporterShipsMap.values()],
    rewards: { gold, xp, medals, warPoints },
    left,
    right,
  };
}

/** Determine whether the friendly fleet is the left or right column of the scoreboard. */
export function determineFriendlySide(
  merged: Pick<MergedScoreboard, 'reporterSide' | 'outcome'>,
  matchCounts: { left: number; right: number },
  battleResult?: string | null,
): 'left' | 'right' {
  if (matchCounts.left !== matchCounts.right) {
    return matchCounts.left > matchCounts.right ? 'left' : 'right';
  }
  if (merged.reporterSide && (!battleResult || !merged.outcome || merged.outcome === battleResult)) {
    return merged.reporterSide;
  }
  return merged.reporterSide ?? 'right';
}

export type SideStatsSummary = {
  count: number;
  avgDamage: number;
  avgXp?: number;
  avgKills: number;
};

/**
 * Compute a side-normalized per-battle performance score (0–100).
 * Weights: 55% Damage vs side avg, 30% Combat impact (kills & survival), 15% Placement percentile.
 */
export function computeBattlePerformanceScore(
  row: { damage: number; xp?: number; kills: number; deaths: number; rankInSide: number },
  sideStats: SideStatsSummary,
): number {
  const avgDmg = Math.max(1, sideStats.avgDamage);
  const avgKills = Math.max(0.5, sideStats.avgKills);
  const count = Math.max(1, sideStats.count);

  const dmgRatio = Math.min(2.2, Math.max(0, row.damage) / avgDmg);
  const killRatio = Math.min(2.2, Math.max(0, row.kills) / avgKills);
  const survival = 1 / (1 + Math.max(0, row.deaths) * 0.3);
  const combatRatio = killRatio * 0.65 + survival * 0.55;
  const placement = count > 1 ? 1 - (Math.max(1, row.rankInSide) - 1) / (count - 1) : 0.7;

  // Map weighted composite around 1.0 (average captain) -> ~58, scaling up to 100 for dominant performances.
  const composite = dmgRatio * 0.55 + combatRatio * 0.3 + (0.4 + placement * 1.1) * 0.15;
  const scaled = 58 * composite;
  return Math.round(Math.min(100, Math.max(0, scaled)) * 100) / 100;
}

export function scoreToLetterRating(score: number): LetterRating {
  if (score >= 88) return 'S+';
  if (score >= 78) return 'S';
  if (score >= 66) return 'A';
  if (score >= 54) return 'B';
  if (score >= 42) return 'C';
  if (score >= 30) return 'D';
  if (score >= 18) return 'F';
  return 'F-';
}

const RATING_ANCHOR_SCORE: Record<string, number> = {
  'S+': 93,
  S: 83,
  A: 72,
  B: 60,
  C: 48,
  D: 36,
  F: 24,
  'F-': 12,
};

/** Midpoint score corresponding to an officer-chosen letter rating, used as an adjustable prior for future OCR battles. */
export function ratingToAnchorScore(rating: unknown): number {
  const key = String(rating ?? '').trim().toUpperCase();
  return RATING_ANCHOR_SCORE[key] ?? 55;
}

/**
 * Blend an officer's manual rating anchor score with subsequent OCR battle scores so future port battles
 * adjust the rating up or down without erasing manual calibration immediately when zero new battles exist.
 */
export function computeAnchoredRating(
  anchorScore: number,
  newBattleScores: number[],
  priorWeight = 2,
): { score: number; rating: LetterRating } {
  const clampedAnchor = Math.min(100, Math.max(0, Number.isFinite(anchorScore) ? anchorScore : 55));
  if (!newBattleScores.length) {
    const score = Math.round(clampedAnchor * 100) / 100;
    return { score, rating: scoreToLetterRating(score) };
  }
  const weight = Math.max(0.5, priorWeight);
  const sum = newBattleScores.reduce((acc, s) => acc + s, 0);
  const raw = (clampedAnchor * weight + sum) / (weight + newBattleScores.length);
  const score = Math.round(Math.min(100, Math.max(0, raw)) * 100) / 100;
  return { score, rating: scoreToLetterRating(score) };
}

/**
 * Aggregate per-battle scores into an overall score & letter rating using Bayesian shrinkage
 * toward a neutral prior (55, weight 0.5) so 1-battle outliers don't prematurely lock S+.
 */
export function computeOverallRating(battleScores: number[]): { score: number; rating: LetterRating } {
  if (!battleScores.length) return { score: 0, rating: 'C' };
  const PRIOR_SCORE = 55;
  const PRIOR_WEIGHT = 0.5;
  const sum = battleScores.reduce((acc, s) => acc + s, 0);
  const score = Math.round(((sum + PRIOR_SCORE * PRIOR_WEIGHT) / (battleScores.length + PRIOR_WEIGHT)) * 100) / 100;
  return { score, rating: scoreToLetterRating(score) };
}

/** Benchmark S+ captains used to anchor automatic fleet rating calibration. */
export const S_PLUS_BENCHMARK_KEYS = ['hound', 'hounnd', 'hounnnd', 'boats', 'esbe', 'dictator', 'skibidipirate'] as const;

export function isSPlusBenchmarkName(names: Array<string | null | undefined>): boolean {
  for (const name of names) {
    const key = normalizeIgn(name);
    if (key && (S_PLUS_BENCHMARK_KEYS as readonly string[]).includes(key)) return true;
    const tokens = String(name ?? '')
      .replace(TAG_PREFIX, '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    if (tokens.some((t) => (S_PLUS_BENCHMARK_KEYS as readonly string[]).includes(t))) return true;
  }
  return false;
}

/**
 * Derive a scaling factor above the 55 baseline from the median of qualifying (rawScore >= 68)
 * S+ benchmark captains so typical S+ performers reach ~92 while individual slumps can still drop.
 */
export function computeSPlusCalibrationScale(
  entries: Array<{ rawScore: number; battles: number; names: Array<string | null | undefined> }>,
): number {
  const sortedBench = entries
    .filter((e) => e.battles >= 1 && e.rawScore >= 68 && isSPlusBenchmarkName(e.names))
    .map((e) => e.rawScore)
    .sort((a, b) => a - b);
  const allTopScores = entries
    .filter((e) => e.battles >= 1 && e.rawScore >= 60)
    .map((e) => e.rawScore);
  const topScore = allTopScores.length ? Math.max(...allTopScores) : 0;
  let anchorScore: number;
  if (sortedBench.length) {
    const mid = Math.floor(sortedBench.length / 2);
    anchorScore =
      sortedBench.length % 2 === 1
        ? sortedBench[mid]
        : (sortedBench[mid - 1] + sortedBench[mid]) / 2;
  } else {
    anchorScore = topScore > 0 ? Math.min(82, topScore) : 82;
  }
  if (anchorScore >= 92) return 1;
  return Math.min(2.6, (92 - 55) / Math.max(8, anchorScore - 55));
}

export function applySPlusCalibration(rawScore: number, scale: number): { score: number; rating: LetterRating } {
  const roundedRaw = Math.round(rawScore * 100) / 100;
  if (rawScore <= 55 || scale <= 1) {
    return { score: roundedRaw, rating: scoreToLetterRating(roundedRaw) };
  }
  const calibrated = Math.round(Math.min(100, 55 + (rawScore - 55) * scale) * 100) / 100;
  return { score: calibrated, rating: scoreToLetterRating(calibrated) };
}

export type Top10Entry = {
  rank: number;
  playerKey: string;
  name: string;
  guildTag: string | null;
  value: number;
  displayValue: string;
  subtext: string;
  battles: number;
};

export type Top10Board = {
  key: string;
  title: string;
  subtitle: string;
  tone: 'positive' | 'negative';
  entries: Top10Entry[];
};

export type Top10Leaderboards = {
  highlights: Top10Board[];
  lowlights: Top10Board[];
};

const fmtCompactDmg = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const fmtCount = (n: number) => Math.round(n).toLocaleString('en-US');

// Ten battles give half weight, fifty give five sixths. Grades never set leaderboard position.
export function rankingPoints(scores: number[]) {
  const total = scores.reduce((sum, score) => sum + Math.min(100, Math.max(0, score)), 0);
  return Math.round(100 * total / (scores.length + 10)) / 100;
}

export function buildTop10Leaderboards(players: any[]): Top10Leaderboards {
  const scored = players.filter((p) => Number(p?.battles ?? 0) > 0);
  const ratePool = scored.filter((p) => Number(p.battles) >= 5);

  const toEntry = (
    p: any,
    rank: number,
    value: number,
    displayValue: string,
    subtext: string,
  ): Top10Entry => ({
    rank,
    playerKey: String(p.playerKey),
    name: String(p.name ?? 'Captain'),
    guildTag: p.guildTag ? String(p.guildTag) : null,
    value,
    displayValue,
    subtext,
    battles: Number(p.battles ?? 0),
  });

  const makeBoard = (
    key: string,
    title: string,
    subtitle: string,
    tone: 'positive' | 'negative',
    list: any[],
    metric: (p: any) => { value: number; display: string; sub: string },
  ): Top10Board => ({
    key,
    title,
    subtitle,
    tone,
    entries: list.slice(0, 10).map((p, i) => {
      const m = metric(p);
      return toEntry(p, i + 1, m.value, m.display, m.sub);
    }),
  });

  const highlights: Top10Board[] = [
    makeBoard(
      'mostWins',
      'Most Wins',
      'Total victories on parsed scoreboards',
      'positive',
      scored
        .filter((p) => Number(p.wins ?? 0) > 0)
        .sort((a, b) => Number(b.wins) - Number(a.wins) || Number(b.score) - Number(a.score) || Number(b.totalDamage) - Number(a.totalDamage)),
      (p) => ({
        value: Number(p.wins),
        display: `${p.wins}W`,
        sub: `${p.winRate != null ? `${p.winRate}%` : '—'} · ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'mostDamage',
      'Most Total Damage',
      'Cumulative damage dealt across battles',
      'positive',
      scored
        .filter((p) => Number(p.totalDamage ?? 0) > 0)
        .sort((a, b) => Number(b.totalDamage) - Number(a.totalDamage) || Number(b.avgDamage) - Number(a.avgDamage)),
      (p) => ({
        value: Number(p.totalDamage),
        display: fmtCompactDmg(Number(p.totalDamage)),
        sub: `${fmtCompactDmg(Number(p.avgDamage))}/PB · ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'highestAvgDamage',
      'Highest Avg Damage',
      'Average damage per battle (5+ PBs)',
      'positive',
      ratePool
        .filter((p) => Number(p.avgDamage ?? 0) > 0)
        .sort((a, b) => Number(b.avgDamage) - Number(a.avgDamage) || Number(b.battles) - Number(a.battles)),
      (p) => ({
        value: Number(p.avgDamage),
        display: fmtCompactDmg(Number(p.avgDamage)),
        sub: `Best ${fmtCompactDmg(Number(p.bestDamage ?? 0))} · ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'bestKd',
      'Best K / D Ratio',
      'Kills per death (5+ PBs)',
      'positive',
      ratePool
        .filter((p) => Number(p.totalKills ?? 0) > 0)
        .sort((a, b) => Number(b.kdRatio) - Number(a.kdRatio) || Number(b.totalKills) - Number(a.totalKills) || Number(a.totalDeaths) - Number(b.totalDeaths)),
      (p) => ({
        value: Number(p.kdRatio),
        display: `${Number(p.kdRatio).toFixed(2)}`,
        sub: `${p.totalKills}K / ${p.totalDeaths}D`,
      }),
    ),
    makeBoard(
      'mostKills',
      'Most Kills',
      'Total enemy ships sunk',
      'positive',
      scored
        .filter((p) => Number(p.totalKills ?? 0) > 0)
        .sort((a, b) => Number(b.totalKills) - Number(a.totalKills) || Number(b.kdRatio) - Number(a.kdRatio)),
      (p) => ({
        value: Number(p.totalKills),
        display: fmtCount(Number(p.totalKills)),
        sub: `${p.totalKills}K / ${p.totalDeaths}D · ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'mostAttended',
      'Most PBs Attended',
      'Active port battle turnout',
      'positive',
      players
        .filter((p) => Number(p?.attendance?.pbAttended ?? p?.battles ?? 0) > 0)
        .sort((a, b) => Number(b.attendance?.pbAttended ?? b.battles ?? 0) - Number(a.attendance?.pbAttended ?? a.battles ?? 0) || Number(b.score ?? 0) - Number(a.score ?? 0)),
      (p) => {
        const count = Number(p.attendance?.pbAttended ?? p.battles ?? 0);
        return {
          value: count,
          display: `${count} PBs`,
          sub: `${p.attendance?.uniquePorts ?? 0} ports · ${p.attendance?.uniqueTimers ?? 0} timers`,
        };
      },
    ),
  ];

  const avgDeaths = (p: any) => Number(p.totalDeaths ?? 0) / Math.max(1, Number(p.battles ?? 1));
  const lowlights: Top10Board[] = [
    makeBoard(
      'mostDeaths',
      'Most Deaths',
      'Highest total sinkings suffered',
      'negative',
      scored
        .filter((p) => Number(p.totalDeaths ?? 0) > 0)
        .sort((a, b) => Number(b.totalDeaths) - Number(a.totalDeaths) || Number(b.battles) - Number(a.battles)),
      (p) => ({
        value: Number(p.totalDeaths),
        display: `${p.totalDeaths}D`,
        sub: `${p.totalKills}K / ${p.totalDeaths}D · ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'highestAvgDeaths',
      'Most Deaths / Battle',
      'Average deaths per battle (5+ PBs)',
      'negative',
      ratePool
        .filter((p) => Number(p.totalDeaths ?? 0) > 0)
        .sort((a, b) => avgDeaths(b) - avgDeaths(a) || Number(b.totalDeaths) - Number(a.totalDeaths)),
      (p) => ({
        value: Math.round(avgDeaths(p) * 100) / 100,
        display: `${avgDeaths(p).toFixed(2)}/PB`,
        sub: `${p.totalDeaths} deaths in ${p.battles} battles`,
      }),
    ),
    makeBoard(
      'mostLosses',
      'Most Losses',
      'Most defeats on parsed scoreboards',
      'negative',
      scored
        .filter((p) => Number(p.losses ?? 0) > 0)
        .sort((a, b) => Number(b.losses) - Number(a.losses) || Number(a.totalDamage) - Number(b.totalDamage)),
      (p) => ({
        value: Number(p.losses),
        display: `${p.losses}L`,
        sub: `${p.wins}W – ${p.losses}L · ${p.winRate ?? 0}%`,
      }),
    ),
    makeBoard(
      'worstKd',
      'Lowest K / D Ratio',
      'Lowest kills per death (5+ PBs)',
      'negative',
      ratePool
        .filter((p) => Number(p.totalDeaths ?? 0) > 0)
        .sort((a, b) => Number(a.kdRatio) - Number(b.kdRatio) || Number(b.totalDeaths) - Number(a.totalDeaths)),
      (p) => ({
        value: Number(p.kdRatio),
        display: `${Number(p.kdRatio).toFixed(2)}`,
        sub: `${p.totalKills}K / ${p.totalDeaths}D`,
      }),
    ),
    makeBoard(
      'lowestAvgDamage',
      'Lowest Avg Damage',
      'Lowest damage per battle (5+ PBs)',
      'negative',
      ratePool
        .filter((p) => Number(p.battles ?? 0) > 0)
        .sort((a, b) => Number(a.avgDamage) - Number(b.avgDamage) || Number(b.battles) - Number(a.battles)),
      (p) => ({
        value: Number(p.avgDamage),
        display: fmtCompactDmg(Number(p.avgDamage)),
        sub: `${p.battles} battles · ${p.wins}W–${p.losses}L`,
      }),
    ),
    makeBoard(
      'lowestWinRate',
      'Lowest Win Rate',
      'Lowest decided win % (5+ PBs)',
      'negative',
      ratePool
        .filter((p) => Number(p.wins ?? 0) + Number(p.losses ?? 0) > 0 && p.winRate != null && (Number(p.losses ?? 0) > 0 || Number(p.winRate) < 100))
        .sort((a, b) => Number(a.winRate) - Number(b.winRate) || Number(b.losses) - Number(a.losses)),
      (p) => ({
        value: Number(p.winRate),
        display: `${p.winRate}%`,
        sub: `${p.wins}W – ${p.losses}L`,
      }),
    ),
  ];

  return { highlights, lowlights };
}

export type MatchMethod = 'manual_link' | 'profile_ign' | 'signup' | 'discord_nick' | 'fuzzy' | 'unmatched';

export type IgnCandidate = {
  confirmed?: boolean;
  discordUserId: string | null;
  playerKey: string;
  key: string;
  source: Exclude<MatchMethod, 'fuzzy' | 'unmatched'>;
  guildTag?: string | null;
};

const SOURCE_PRIORITY: Record<Exclude<MatchMethod, 'fuzzy' | 'unmatched'>, number> = {
  manual_link: 0,
  profile_ign: 1,
  signup: 2,
  discord_nick: 3,
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}

// Restrict visual folding to candidate comparison. In particular, do not
// change persisted keys, merge distinct rows, or rewrite numeric suffixes.
const LOOKALIKES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i',
};

function visualIgnKey(key: string): string {
  const latin = key.replace(/[аеорсхуі]/g, ch => LOOKALIKES[ch]);
  return ocrConfusableKey(latin).replace(/rn/g, 'm').replace(/vv/g, 'w');
}

function compatibleScripts(a: string, b: string) {
  // Pure Cyrillic and pure Latin names can be different players.
  return !(/^[а-яёі]+$/i.test(a) && /^[a-z]+$/i.test(b)) &&
    !(/^[а-яёі]+$/i.test(b) && /^[a-z]+$/i.test(a));
}

export function matchIgnToCandidates(
  ign: string,
  candidates: IgnCandidate[],
): {
  discordUserId: string | null;
  playerKey: string | null;
  method: MatchMethod;
  confidence: number;
  guildTag: string | null;
} {
  const ignKey = normalizeIgn(ign);
  if (!ignKey) return { discordUserId: null, playerKey: null, method: 'unmatched', confidence: 0, guildTag: null };

  const exact = candidates
    .filter((c) => c.key === ignKey)
    .sort((a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source]);

  if (exact.length > 0) {
    const topPriority = SOURCE_PRIORITY[exact[0].source];
    let topTier = exact.filter((c) => SOURCE_PRIORITY[c.source] === topPriority);
    if (exact[0].source !== 'manual_link') {
      const tag = extractIgnGuildTag(ign);
      const confirmed = new Set(candidates.filter(c => c.confirmed).map(c => c.playerKey));
      const tagged = tag ? topTier.filter(c => normalizePlayerGuildTag(c.guildTag) === tag) : [];
      if (tagged.length) topTier = tagged;
      const roster = topTier.filter(c => confirmed.has(c.playerKey));
      if (roster.length) topTier = roster;
    }
    const distinctTargets = new Set(topTier.map((c) => c.playerKey));
    if (distinctTargets.size === 1) {
      const best = topTier[0];
      const conf = best.source === 'manual_link' ? 1 : best.source === 'profile_ign' ? 0.98 : best.source === 'signup' ? 0.92 : 0.85;
      return {
        discordUserId: best.discordUserId,
        playerKey: best.playerKey,
        method: best.source,
        confidence: conf,
        guildTag: best.guildTag ?? null,
      };
    }
    // Never fall through from an ambiguous exact match to a fuzzy guess.
    return { discordUserId: null, playerKey: null, method: 'unmatched', confidence: 0, guildTag: null };
  }

  // Prefer known visual substitutions to generic edits. Keep these folds
  // out of persisted keys so distinct exact names remain distinct.
  if (ignKey.length >= 5) {
    const observed = visualIgnKey(ignKey);
    const inner = ignKey.length >= 6 && /^x.*x$/.test(ignKey) ? ignKey.slice(1, -1) : null;
    const tag = extractIgnGuildTag(ign);
    const tiers: IgnCandidate[][] = [[], [], []];
    for (const c of candidates) {
      if (!c.key || Math.abs(c.key.length - ignKey.length) > 2) continue;
      if (!compatibleScripts(ignKey, c.key)) continue;
      if (inner === c.key) tiers[1].push(c);
      if (c.key.length < 5) continue;
      const distance = levenshtein(ignKey, c.key);
      // A thin stem may have disappeared next to another vertical stroke.
      // Require a unique target even if a second spelling looks equally plausible.
      const target = visualIgnKey(c.key);
      const collapsed = distance === 1 && observed.replace(/i{2,}/g, 'i') === target.replace(/i{2,}/g, 'i');
      if (distance <= 2 && (target === observed || collapsed)) tiers[0].push(c);
      else if (ignKey.length >= 6 && distance === 1) tiers[2].push(c);
    }
    for (const [index, tier] of tiers.entries()) {
      if (!tier.length) continue;
      let eligible = tier.filter(c => !tag || !c.guildTag || normalizePlayerGuildTag(c.guildTag) === tag);
      if (new Set(eligible.map(c => c.playerKey)).size > 1) {
        const confirmed = new Set(candidates.filter(c => c.confirmed).map(c => c.playerKey));
        const roster = eligible.filter(c => confirmed.has(c.playerKey));
        if (roster.length) eligible = roster;
      }
      if (new Set(eligible.map(c => c.playerKey)).size !== 1) break;
      const best = eligible.sort((a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source])[0];
      return {
        discordUserId: best.discordUserId,
        playerKey: best.playerKey,
        method: 'fuzzy',
        confidence: [0.78, 0.74, 0.72][index],
        guildTag: best.guildTag ?? null,
      };
    }
  }

  return { discordUserId: null, playerKey: null, method: 'unmatched', confidence: 0, guildTag: null };
}

/** A fuzzy read cannot claim a player already seen elsewhere on this side. */
export function matchScoreboardSide(rows: { ign: string }[], candidates: IgnCandidate[]) {
  const matches = rows.map(row => matchIgnToCandidates(row.ign, candidates));
  const counts = new Map<string, number>();
  for (const { playerKey } of matches) {
    if (playerKey) counts.set(playerKey, (counts.get(playerKey) ?? 0) + 1);
  }
  return matches.map(match =>
    match.method === 'fuzzy' && match.playerKey && (counts.get(match.playerKey) ?? 0) > 1
      ? { discordUserId: null, playerKey: null, method: 'unmatched' as const, confidence: 0, guildTag: null }
      : match,
  );
}

/**
 * Normalize a manually entered or parsed player guild tag (supports tags like "WO." and "AK+").
 */
export function normalizePlayerGuildTag(raw: unknown): string | null {
  const s = String(raw ?? '')
    .trim()
    .replace(/^[\[(【]+|[\])】]+$/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._+-]/g, '')
    .slice(0, 20);
  return s || null;
}

/**
 * Strip leading `[TAG]` / `(TAG)` prefixes from a display name when they match the resolved `guildTag`
 * so UI badges never render duplicate `[DED][DED]MaJieMao` labels.
 */
export function stripDuplicateGuildPrefix(name: string, guildTag: string | null | undefined): string {
  const rawName = String(name ?? '').trim();
  const tag = normalizePlayerGuildTag(guildTag);
  if (!rawName || !tag) return rawName;
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = rawName
    .replace(new RegExp(`^(?:[\\[(【]\\s*${escaped}\\s*[\\])】]\\s*)+`, 'i'), '')
    .trim();
  return stripped || rawName;
}

export type ExtractedBatchItem = {
  id: string;
  extracted: ExtractedScreenshot;
};

export type GroupedBattleBatch<T extends ExtractedBatchItem = ExtractedBatchItem> = {
  groupIndex: number;
  portName: string | null;
  outcome: 'WIN' | 'LOSS' | 'DRAW' | null;
  reporterName: string | null;
  reporterShip: string | null;
  battleSize: string;
  leftCount: number;
  rightCount: number;
  items: T[];
};

type BatchRowDigest = { key: string; confKey: string; side: 'L' | 'R'; damage: number; kills: number; deaths: number };

function digestScreenshot(ex: ExtractedScreenshot) {
  const portKey = normalizeIgn(ex.portName ?? '');
  const outcome = normalizeOutcome(ex.outcome);
  const reporterKey = normalizeIgn(ex.reporterName ?? '');
  const wp = ex.rewards?.warPoints != null ? coerceOptionalInt(ex.rewards.warPoints) : null;
  const rows: BatchRowDigest[] = [];
  const pushSide = (side: 'L' | 'R', list?: ExtractedScoreboardPlayer[]) => {
    for (const r of list ?? []) {
      const k = normalizeIgn(r?.name);
      if (!k) continue;
      const { kills, deaths } = parseKd(r.kd, r.kills, r.deaths);
      rows.push({
        key: k,
        confKey: ocrConfusableKey(k),
        side,
        damage: parseScoreboardNumber(r.damage),
        kills,
        deaths,
      });
    }
  };
  pushSide('L', ex.left);
  pushSide('R', ex.right);
  return { portKey, outcome, reporterKey, wp, rows };
}

function shotsMatchSameBattle(a: ReturnType<typeof digestScreenshot>, b: ReturnType<typeof digestScreenshot>): boolean {
  if (a.portKey && b.portKey && a.portKey !== b.portKey) {
    if (!a.portKey.includes(b.portKey) && !b.portKey.includes(a.portKey) && levenshtein(a.portKey, b.portKey) > 1) {
      return false;
    }
  }
  if (a.outcome && b.outcome && a.outcome !== b.outcome) return false;

  const bBySideKey = new Map<string, BatchRowDigest>();
  const bBySideConf = new Map<string, BatchRowDigest>();
  for (const r of b.rows) {
    bBySideKey.set(`${r.side}:${r.key}`, r);
    if (r.confKey.length >= 4) bBySideConf.set(`${r.side}:${r.confKey}`, r);
  }

  let matchedStats = 0;
  let sameNameAnySide = 0;
  let conflicts = 0;
  const bAll = new Map(b.rows.map((r) => [r.key, r]));

  for (const ra of a.rows) {
    const rbSame = bBySideKey.get(`${ra.side}:${ra.key}`) ?? (ra.confKey.length >= 4 ? bBySideConf.get(`${ra.side}:${ra.confKey}`) : undefined);
    if (rbSame) {
      const dmgClose = ra.damage > 0 && rbSame.damage > 0 && Math.abs(ra.damage - rbSame.damage) <= 1000;
      const kdSame = ra.kills === rbSame.kills && ra.deaths === rbSame.deaths;
      if (dmgClose || (kdSame && ra.damage > 0 && rbSame.damage > 0)) {
        matchedStats++;
      } else if (ra.damage > 0 && rbSame.damage > 0 && Math.abs(ra.damage - rbSame.damage) > 1000 && !kdSame) {
        conflicts++;
      }
      continue;
    }
    const rbAny = bAll.get(ra.key);
    if (rbAny && ra.damage > 0 && rbAny.damage > 0) {
      const dmgClose = Math.abs(ra.damage - rbAny.damage) <= 1000;
      const kdSame = ra.kills === rbAny.kills && ra.deaths === rbAny.deaths;
      if (dmgClose || kdSame) sameNameAnySide++;
    }
  }

  if (conflicts >= 2) return false;
  if (matchedStats >= 2) return true;
  if (matchedStats + sameNameAnySide >= 3 && conflicts === 0) return true;

  if (
    a.portKey &&
    b.portKey &&
    (a.portKey === b.portKey || levenshtein(a.portKey, b.portKey) <= 1) &&
    a.reporterKey &&
    b.reporterKey &&
    a.reporterKey === b.reporterKey &&
    ((a.wp && b.wp && a.wp === b.wp) || matchedStats >= 1 || sameNameAnySide >= 1)
  ) {
    return true;
  }

  return false;
}

/**
 * Group an uploaded batch of extracted scoreboard screenshots into logical battles.
 * Overlapping scrolled parts from the same battle are merged into one group; non-scoreboards go to `skipped`.
 */
export function groupExtractedScreenshots<T extends ExtractedBatchItem>(
  items: T[],
  maxPerBattle = 10,
): { groups: GroupedBattleBatch<T>[]; skipped: T[] } {
  const skipped: T[] = [];
  const buckets: Array<{ items: T[]; digests: Array<ReturnType<typeof digestScreenshot>> }> = [];

  for (const item of items) {
    const ex = item?.extracted;
    if (!ex?.isScoreboard || (!ex.left?.length && !ex.right?.length)) {
      skipped.push(item);
      continue;
    }
    const digest = digestScreenshot(ex);
    let targetBucket: (typeof buckets)[number] | null = null;
    for (const b of buckets) {
      if (b.items.length >= maxPerBattle) continue;
      if (b.digests.some((d) => shotsMatchSameBattle(d, digest))) {
        targetBucket = b;
        break;
      }
    }
    if (targetBucket) {
      targetBucket.items.push(item);
      targetBucket.digests.push(digest);
    } else {
      buckets.push({ items: [item], digests: [digest] });
    }
  }

  const groups: GroupedBattleBatch<T>[] = buckets.map((b, groupIndex) => {
    const merged = mergeScoreboardParts(b.items.map((x) => x.extracted));
    const leftCount = merged?.left.length ?? 0;
    const rightCount = merged?.right.length ?? 0;
    const n = Math.max(leftCount, rightCount);
    return {
      groupIndex,
      portName: merged?.portName ?? null,
      outcome: merged?.outcome ?? null,
      reporterName: merged?.reporterName ?? null,
      reporterShip: merged?.reporterShip ?? null,
      battleSize: `${n}v${n}`,
      leftCount,
      rightCount,
      items: b.items,
    };
  });

  return { groups, skipped };
}
