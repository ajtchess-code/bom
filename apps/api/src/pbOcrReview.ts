import { randomUUID, createHash } from 'node:crypto';
import { normalizeIgn, normalizePlayerGuildTag, type ScoreboardRead } from '@bom/shared';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type State = { stats: any[]; meta: any[]; cache: any[]; images: string[] };
export const reviewSchema = `
ALTER TABLE pb_aar_player_stats ADD COLUMN IF NOT EXISTS ocr_evidence jsonb NOT NULL DEFAULT '{}';
ALTER TABLE pb_aar_player_stats ADD COLUMN IF NOT EXISTS ocr_verified jsonb NOT NULL DEFAULT '{}';
ALTER TABLE pb_aar_scoreboard_meta ADD COLUMN IF NOT EXISTS row_audit jsonb;
CREATE TABLE IF NOT EXISTS pb_ocr_history (
 id uuid PRIMARY KEY, guild_id text NOT NULL, battle_id uuid NOT NULL REFERENCES pb_battles(id) ON DELETE CASCADE,
 actor text NOT NULL, kind text NOT NULL, status text NOT NULL, before_state jsonb NOT NULL, after_state jsonb NOT NULL,
 summary jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), modified_by text, modified_at timestamptz
);
CREATE INDEX IF NOT EXISTS pb_ocr_history_idx ON pb_ocr_history(guild_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS pb_ocr_aliases (
 guild_id text NOT NULL, side text NOT NULL, raw_key text NOT NULL, raw_name text NOT NULL,
 canonical text NOT NULL, player_key text NOT NULL, discord_user_id text, guild_tag text, action_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(guild_id,side,raw_key,action_id)
);
CREATE INDEX IF NOT EXISTS pb_ocr_alias_action ON pb_ocr_aliases(action_id);
`;

const tables = {
  stats: 'pb_aar_player_stats',
  meta: 'pb_aar_scoreboard_meta',
  cache: 'pb_aar_image_extractions',
} as const;
const conflict = (message: string) => Object.assign(new Error(message), { statusCode: 409 });
export const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export async function readState(tx: Query, guild: string, battle: string, lock = false): Promise<State> {
  const args = [guild, battle];
  if (lock) {
    const res = await tx.query('SELECT id FROM pb_battles WHERE guild_id=$1 AND id=$2 FOR UPDATE', args);
    if (!res.rows.length) throw conflict('Battle no longer exists.');
    for (const t of [...Object.values(tables), 'pb_aar_images'])
      await tx.query('SELECT 1 FROM ' + t + ' WHERE guild_id=$1 AND battle_id=$2 FOR UPDATE', args);
  }
  const { rows } = await tx.query(
    `SELECT
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM pb_aar_player_stats s WHERE guild_id=$1 AND battle_id=$2) stats,
 (SELECT jsonb_agg(to_jsonb(m)) FROM pb_aar_scoreboard_meta m WHERE guild_id=$1 AND battle_id=$2) meta,
 (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.image_id) FROM pb_aar_image_extractions e WHERE guild_id=$1 AND battle_id=$2) cache,
 (SELECT jsonb_agg(id::text||':'||md5(bytes) ORDER BY position,created_at,id) FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2) images`,
    args,
  );
  const r = rows[0];
  return { stats: r.stats ?? [], meta: r.meta ?? [], cache: r.cache ?? [], images: r.images ?? [] };
}

async function restore(tx: Query, guild: string, battle: string, state: State) {
  for (const k of Object.keys(tables) as (keyof typeof tables)[]) {
    const t = tables[k];
    await tx.query('DELETE FROM ' + t + ' WHERE guild_id=$1 AND battle_id=$2', [guild, battle]);
    await tx.query(
      'INSERT INTO ' +
        t +
        ' SELECT * FROM jsonb_populate_recordset(NULL::' +
        t +
        ',$1::jsonb) WHERE guild_id=$2 AND battle_id=$3',
      [JSON.stringify(state[k]), guild, battle],
    );
  }
}

export function summarize(before: State, after: State) {
  const fields = [
    'ign',
    'player_key',
    'guild_tag',
    'damage',
    'kills',
    'deaths',
    'match_method',
    'ship_name',
    'ship_rate',
    'rank_in_side',
    'is_fleet_admiral',
  ];
  const key = (r: any) => r.side + ':' + r.ign_key;
  const old = new Map(before.stats.map((r) => [key(r), r]));
  const changes: any[] = [];
  for (const row of after.stats) {
    const prev = old.get(key(row));
    old.delete(key(row));
    const diff = fields.filter((f) => !prev || row[f] !== prev[f]).map((f) => [f, prev?.[f], row[f]]);
    if (diff.length) changes.push({ side: row.side, name: row.ign, type: prev ? 'changed' : 'added', diff });
  }
  for (const r of old.values()) changes.push({ side: r.side, name: r.ign, type: 'removed', diff: [] });
  const warnings: string[] = [];
  for (const side of ['ALLY', 'ENEMY']) {
    const n = before.stats.filter((r) => r.side === side).length - after.stats.filter((r) => r.side === side).length;
    if (n > 0) warnings.push(side + ' lost ' + n + ' row(s)');
  }
  if (old.size) warnings.push(old.size + ' previous name(s) missing');
  return { before: before.stats.length, after: after.stats.length, changes, warnings };
}

export async function journal(
  tx: Query,
  guild: string,
  battle: string,
  actor: string,
  kind: string,
  before: State,
  after: State,
  preview: boolean,
  id = randomUUID(),
  extra: Record<string, unknown> = {},
) {
  const summary = { ...summarize(before, after), ...extra };
  await tx.query(
    "UPDATE pb_ocr_history SET status='superseded' WHERE guild_id=$1 AND battle_id=$2 AND status='preview'",
    [guild, battle],
  );
  await tx.query(
    `INSERT INTO pb_ocr_history(id,guild_id,battle_id,actor,kind,status,before_state,after_state,summary)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      id,
      guild,
      battle,
      actor,
      kind,
      preview ? 'preview' : 'applied',
      JSON.stringify(before),
      JSON.stringify(after),
      JSON.stringify(summary),
    ],
  );
  return id;
}

export async function transition(
  tx: Query,
  guild: string,
  id: string,
  actor: string,
  mode: 'apply' | 'undo' | 'discard',
  allowLoss = false,
) {
  const action = (await tx.query('SELECT * FROM pb_ocr_history WHERE id=$1 AND guild_id=$2', [id, guild])).rows[0];
  if (!action) throw conflict('Action no longer exists.');
  const current = await readState(tx, guild, action.battle_id, true);
  const latest = (await tx.query('SELECT status FROM pb_ocr_history WHERE id=$1 FOR UPDATE', [id])).rows[0];
  const undo = mode === 'undo';
  if (latest?.status !== (undo ? 'applied' : 'preview')) throw conflict('This action is no longer current.');
  if (mode !== 'discard') {
    if (!undo && action.summary.warnings.length && !allowLoss)
      throw conflict('Acknowledge missing players before applying this scan.');
    if (!undo && action.summary.blocked)
      throw conflict('Correct the missing verified rows before replacing this scoreboard.');
    const expected: State = undo ? action.after_state : action.before_state;
    // jsonb comparison ignores object-key ordering and retains timestamp precision.
    const equal = (
      await tx.query('SELECT $1::jsonb=$2::jsonb AS ok', [JSON.stringify(expected), JSON.stringify(current)])
    ).rows[0].ok;
    if (!equal) throw conflict('This battle or its images changed. Refresh before continuing.');
    if (!undo && action.summary.dictionary && action.summary.dictionary !== (await dictionaryVersion(tx, guild)))
      throw conflict('Alias or guild assignments changed. Generate a fresh preview.');
    await restore(tx, guild, action.battle_id, undo ? action.before_state : action.after_state);
    if (undo) await tx.query('DELETE FROM pb_ocr_aliases WHERE guild_id=$1 AND action_id=$2', [guild, id]);
  }
  await tx.query('UPDATE pb_ocr_history SET status=$1,modified_by=$2,modified_at=now() WHERE id=$3', [
    undo ? 'undone' : mode === 'apply' ? 'applied' : 'discarded',
    actor,
    id,
  ]);
}

export async function dictionaryVersion(tx: Query, guild: string) {
  return (
    await tx.query(
      `SELECT md5(COALESCE((SELECT string_agg(to_jsonb(l)::text,',' ORDER BY ign_key) FROM pb_player_ign_links l WHERE guild_id=$1),'')||
 COALESCE((SELECT string_agg(to_jsonb(o)::text,',' ORDER BY player_key) FROM pb_player_guild_overrides o WHERE guild_id=$1),'')||
 COALESCE((SELECT string_agg(to_jsonb(a)::text,',' ORDER BY action_id,side,raw_key) FROM pb_ocr_aliases a WHERE guild_id=$1),'')) v`,
      [guild],
    )
  ).rows[0].v;
}

export function buildDictionary(aliases: any[]) {
  const map = new Map<string, any>();
  for (const a of aliases) {
    const k = a.side + ':' + a.raw_key;
    const prior = map.get(k);
    if (!map.has(k)) {
      map.set(k, a);
      continue;
    }
    if (!prior || normalizeIgn(prior.canonical) !== normalizeIgn(a.canonical)) {
      map.set(k, null);
      continue;
    }
    if (prior.player_key === a.player_key || a.player_key.startsWith('unlinked:')) continue;
    map.set(k, prior.player_key.startsWith('unlinked:') ? a : null);
  }
  return map;
}

export function evidence(reads: ScoreboardRead[], images: any[], row: any, sideSize: number) {
  const flags = new Set<string>();
  const names = new Set(reads.map((r) => normalizeIgn(r.name)));
  if (names.size > 1) flags.add('Name disagreement');
  if (new Set(reads.map((r) => r.imageIndex)).size < reads.length) flags.add('Duplicate row');
  if (new Set(reads.map((r) => r.damage)).size > 1 || reads.some((r) => r.uncertainDamage)) flags.add('Check damage');
  if (new Set(reads.map((r) => r.kills + '/' + r.deaths)).size > 1 || reads.some((r) => r.uncertainKd))
    flags.add('Check K/D');
  if (row.damage > 10000000 || (!row.damage && row.kills)) flags.add('Unusual damage');
  if (row.kills > Math.max(20, sideSize * 2) || row.deaths > 20) flags.add('Unusual K/D');
  const scores = reads.map((r) => r.agreement).filter((n): n is number => typeof n === 'number');
  const confidence = scores.length ? Math.round((100 * scores.reduce((a, b) => a + b, 0)) / scores.length) : null;
  if (confidence !== null && confidence < 65) flags.add('Low name agreement');
  const source = reads.find((r) => r.rect && normalizeIgn(r.name) === row.ignKey) ?? reads.find((r) => r.rect);
  const img = source ? images[source.imageIndex] : null;
  return {
    raw: row.ign,
    flags: [...flags],
    confidence,
    alternatives: [...new Set(reads.flatMap((r) => [r.name, ...(r.alternatives ?? [])]))].slice(0, 12),
    sightings: reads.length,
    crop: img ? { image: img.img.id, hash: img.hash, rect: source?.rect } : null,
  };
}

// A rescan can change spelling. Only carry an edit across an unambiguous
// row match. Block a replacement when a protected row disappeared.
export function protectRows(rows: any[], old: any[], flip = false) {
  const missing: string[] = [];
  for (const prev of old) {
    const verified = prev.ocr_verified ?? {};
    const manual = prev.match_method === 'manual_link';
    const side = flip ? (prev.side === 'ALLY' ? 'ENEMY' : 'ALLY') : prev.side;
    const candidates = rows.filter((r) => r.side === side);
    const exact = candidates.find((r) => r.ignKey === prev.ign_key);
    const same = candidates.filter((r) => r.playerKey === prev.player_key);
    const row = exact ?? (same.length === 1 ? same[0] : null);
    if (!row) {
      if (manual || Object.keys(verified).length) missing.push(prev.ign);
      continue;
    }
    if (verified.ign && !flip && row.matchMethod === 'unmatched' && prev.match_method === 'unmatched')
      row.playerKey = prev.player_key;
    if (
      manual ||
      verified.identity ||
      (prev.discord_user_id && +prev.match_confidence > row.matchConfidence && !flip)
    ) {
      Object.assign(row, {
        playerKey: prev.player_key,
        discordUserId: prev.discord_user_id,
        matchConfidence: +prev.match_confidence,
        matchMethod: prev.match_method,
      });
    }
    for (const [src, dest] of Object.entries({
      ign: 'ign',
      damage: 'damage',
      kills: 'kills',
      deaths: 'deaths',
      xp: 'xp',
      ship_rate: 'shipRate',
      ship_name: 'shipName',
      guild_tag: 'guildTag',
    })) {
      if (verified[src]) row[dest] = prev[src];
    }
    row.verified = verified;
  }
  return missing;
}

export function suggestRows(rows: any[], known: any[]) {
  const index = new Map<string, any[]>();
  const variants = (key: string) =>
    key.length < 5 ? [key] : [key, ...Array.from(key, (_, i) => key.slice(0, i) + key.slice(i + 1))];
  for (const entry of known) {
    const key = normalizeIgn(entry.name);
    if (!key) continue;
    for (const part of new Set(variants(key))) {
      const id = entry.side + ':' + part;
      const group = index.get(id) ?? [];
      group.push({ ...entry, key });
      index.set(id, group);
    }
  }
  return rows.map((r) => {
    const key = normalizeIgn(r.ign);
    const possible = new Map<string, any>();
    for (const part of variants(key)) {
      for (const c of index.get(r.side + ':' + part) ?? []) {
        if (c.player_key === r.player_key || (r.guild_tag && c.guild_tag && r.guild_tag !== c.guild_tag)) continue;
        if (c.key !== key && key.length === c.key.length && [...key].filter((ch, i) => ch !== c.key[i]).length > 1)
          continue;
        possible.set(c.player_key, c);
      }
    }
    const matches = [...possible.values()].sort((a, b) => Number(b.verified) - Number(a.verified) || b.n - a.n);
    const flags: string[] = [...(r.ocr_evidence?.flags ?? [])];
    if (r.side === 'ALLY' && r.match_method === 'unmatched') flags.push('Unrecognized');
    if (r.match_method === 'fuzzy' || (r.match_method !== 'unmatched' && +r.match_confidence < 0.9))
      flags.push('Low identity confidence');
    if (r.repeated || matches.length) flags.push('Possible duplicate');
    if (r.ambiguous) flags.push('Conflicting aliases');
    const suggestion =
      matches.length === 1 && matches[0].verified && !r.ambiguous && !r.repeated && r.match_method === 'unmatched'
        ? matches[0]
        : null;
    return { ...r, flags, suggestion, similar: matches.slice(0, 4) };
  });
}

type ReviewDeps = {
  pool: { connect: () => Promise<PoolClient> };
  access: (req: any, reply: any) => Promise<boolean>;
  guild: string;
  actor: (req: any) => string;
  refresh: () => Promise<unknown>;
};
const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const statFields = ['damage', 'kills', 'deaths'] as const;
const version = (r: any) =>
  digest([
    r.id,
    r.ign,
    r.player_key,
    r.discord_user_id,
    r.guild_tag,
    r.damage,
    r.kills,
    r.deaths,
    r.updated_at,
    r.ocr_verified,
  ]);

export async function correctRows(
  tx: PoolClient,
  guild: string,
  battle: string,
  actor: string,
  items: any[],
  audit?: any,
) {
  const before = await readState(tx, guild, battle, true);
  const id = randomUUID();
  const updated = new Set<string>();
  const labels: Record<string, boolean>[] = [];
  for (const item of items) {
    const old = (
      await tx.query('SELECT * FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id=$2 AND id=$3', [
        guild,
        battle,
        item.id,
      ])
    ).rows[0];
    if (!old || item.version !== version(old) || updated.has(item.id))
      throw conflict('A row changed. Reload the review list.');
    updated.add(item.id);
    const verified = { ...old.ocr_verified };
    const results: Record<string, boolean> = {};
    const row = { ...old };
    const mark = (field: string, ok: boolean) => {
      if (!verified[field]) results[field] = ok;
      verified[field] = true;
    };
    if ('name' in item) {
      const name = String(item.name ?? '').trim();
      if (!normalizeIgn(name) || name.length > 120 || typeof item.name !== 'string')
        throw invalid('Enter a valid captain name.');
      mark('ign', normalizeIgn(old.ign) === normalizeIgn(name));
      row.ign = name;
      if (name !== old.ign && !old.discord_user_id && old.match_method === 'unmatched') {
        row.player_key = (old.side === 'ALLY' ? 'unlinked:' : 'enemy:') + normalizeIgn(name);
      }
    }
    if ('guildTag' in item) {
      row.guild_tag = normalizePlayerGuildTag(item.guildTag);
      if (item.guildTag && !row.guild_tag) throw invalid('Invalid guild tag.');
      mark('guild_tag', row.guild_tag === old.guild_tag);
    }
    if ('target' in item) {
      const key = String(item.target);
      const member = (
        await tx.query(
          `SELECT user_id FROM member_profiles WHERE guild_id=$1 AND user_id=$2
      UNION SELECT user_id FROM pb_signups WHERE guild_id=$1 AND user_id=$2`,
          [guild, key],
        )
      ).rows[0];
      const known = (
        await tx.query(
          'SELECT discord_user_id FROM pb_aar_player_stats WHERE guild_id=$1 AND side=$2 AND player_key=$3 LIMIT 1',
          [guild, row.side, key],
        )
      ).rows[0];
      if (!member && !known) throw invalid('Choose an existing captain.');
      row.discord_user_id = member?.user_id ?? known?.discord_user_id ?? null;
      row.player_key = key;
      row.match_method = 'manual_link';
      row.match_confidence = 1;
      mark('identity', old.player_key === key);
    }
    if (
      row.player_key !== old.player_key &&
      (
        await tx.query(
          'SELECT 1 FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id=$2 AND side=$3 AND player_key=$4 AND id<>$5',
          [guild, battle, row.side, row.player_key, row.id],
        )
      ).rows.length
    )
      throw conflict('That captain already has a row on this side. Review the duplicate before assigning credit.');
    for (const f of statFields)
      if (f in item) {
        const n = item[f];
        if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647)
          throw invalid('Stats must be nonnegative whole numbers.');
        mark(f, old[f] === n);
        row[f] = n;
      }
    if (!('name' in item || 'target' in item || 'guildTag' in item || statFields.some((f) => f in item)))
      throw invalid('Choose fields to verify.');
    if ('name' in item || 'target' in item) {
      const spellingOnly = row.side === 'ALLY' && !verified.identity;
      await tx.query(
        `INSERT INTO pb_ocr_aliases(guild_id,side,raw_key,raw_name,canonical,player_key,discord_user_id,guild_tag,action_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          guild,
          row.side,
          row.ign_key,
          row.ocr_evidence?.raw ?? old.ign,
          row.ign,
          spellingOnly ? 'unlinked:' + normalizeIgn(row.ign) : row.player_key,
          spellingOnly ? null : row.discord_user_id,
          row.guild_tag,
          id,
        ],
      );
    }
    labels.push(results);
    await tx.query(
      `UPDATE pb_aar_player_stats SET ign=$4,player_key=$5,discord_user_id=$6,match_method=$7,match_confidence=$8,
    guild_tag=$9, damage=$10,kills=$11,deaths=$12,ocr_verified=$13,updated_at=now() WHERE guild_id=$1 AND battle_id=$2 AND id=$3`,
      [
        guild,
        battle,
        row.id,
        row.ign,
        row.player_key,
        row.discord_user_id,
        row.match_method,
        row.match_confidence,
        row.guild_tag,
        row.damage,
        row.kills,
        row.deaths,
        JSON.stringify(verified),
      ],
    );
  }
  let rowAudit = null;
  if (audit) {
    const { expected, duplicates } = audit;
    if (
      !Number.isSafeInteger(expected) ||
      !Number.isSafeInteger(duplicates) ||
      duplicates < 0 ||
      expected < 1 ||
      duplicates > before.stats.length ||
      expected < before.stats.length - duplicates
    )
      throw invalid('Check the expected and duplicate row counts.');
    rowAudit = {
      expected,
      duplicates,
      missing: expected - before.stats.length + duplicates,
      detected: before.stats.length,
    };
  }
  await tx.query(
    `UPDATE pb_aar_scoreboard_meta SET unmatched_ally_count=(SELECT count(*) FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id=$2 AND side='ALLY' AND match_method='unmatched'),row_audit=coalesce($3::jsonb,row_audit),updated_at=now() WHERE guild_id=$1 AND battle_id=$2`,
    [guild, battle, rowAudit ? JSON.stringify(rowAudit) : null],
  );
  const after = await readState(tx, guild, battle);
  return journal(tx, guild, battle, actor, 'review', before, after, false, id, { labels, rowAudit });
}

export function needsReview(r: any) {
  const v = r.ocr_verified ?? {};
  return r.flags.some((flag: string) => {
    if (/damage/i.test(flag)) return !v.damage;
    if (flag.includes('K/D')) return !v.kills || !v.deaths;
    if (/name/i.test(flag)) return !v.ign;
    if (flag === 'Duplicate row') return !r.row_audit;
    return !v.identity;
  });
}

export function reviewMetrics(actions: any[]) {
  const totals: Record<string, { correct: number; checked: number }> = {};
  const counts = { missing: 0, duplicates: 0, expected: 0, detected: 0 };
  const audited = new Set<string>();
  for (const { summary, battle_id } of actions) {
    for (const label of summary.labels ?? []) {
      for (const [field, ok] of Object.entries(label)) {
        const item = (totals[field] ??= { correct: 0, checked: 0 });
        item.checked++;
        item.correct += Number(ok);
      }
    }
    if (summary.rowAudit && !audited.has(battle_id)) {
      audited.add(battle_id);
      for (const f of Object.keys(counts) as (keyof typeof counts)[]) counts[f] += summary.rowAudit[f];
    }
  }
  return { fields: totals, counts };
}

export function registerOcrReview(app: any, deps: ReviewDeps) {
  const { pool, guild, actor } = deps;
  const base = '/v1/wosb/rankings/ocr';
  const handle =
    (fn: (tx: PoolClient, req: any, res: any) => Promise<any>, write = false) =>
    async (req: any, res: any) => {
      if (!(await deps.access(req, res))) return;
      const tx = await pool.connect();
      let result;
      try {
        if (write) await tx.query('BEGIN');
        result = await fn(tx, req, res);
        if (write) await tx.query('COMMIT');
      } catch (e: any) {
        if (write) await tx.query('ROLLBACK').catch(() => {});
        if (e.statusCode) return res.code(e.statusCode).send({ message: e.message });
        throw e;
      } finally {
        tx.release();
      }
      if (write && result.refresh) await deps.refresh();
      return result;
    };
  app.get(
    base,
    handle(async (tx, req) => {
      const q = req.query ?? {};
      const data = async (sql: string, args: any[] = [guild]) => (await tx.query(sql, args)).rows;
      const known = await data(`SELECT side, player_key, max(discord_user_id) discord_user_id,
    (array_agg(ign ORDER BY (match_method='manual_link' OR ocr_verified?'ign') DESC,updated_at DESC))[1] name,
    max(guild_tag) guild_tag,count(distinct battle_id)::int n,
    bool_or(match_method IN ('manual_link','profile_ign') OR ocr_verified?'ign') verified
    FROM pb_aar_player_stats WHERE guild_id=$1 GROUP BY side,player_key`);
      const aliases = await data(`SELECT DISTINCT ON(side,raw_key,player_key,canonical) *
    FROM pb_ocr_aliases a WHERE guild_id=$1 ORDER BY side,raw_key,player_key,canonical,created_at DESC`);
      const dict = buildDictionary(aliases);
      for (const a of aliases) a.ambiguous = dict.get(a.side + ':' + a.raw_key) === null;
      const rows =
        await data(`SELECT s.id,s.ign,s.ign_key,s.player_key,s.discord_user_id,s.battle_id,s.side,s.match_method,s.match_confidence,s.guild_tag,s.damage,s.kills,s.deaths,s.ocr_evidence,s.ocr_verified,s.updated_at,b.port_name,b.starts_at,m.row_audit,
    count(*) OVER (PARTITION BY s.battle_id,s.side,s.player_key)>1 repeated,
    count(*) OVER (PARTITION BY s.battle_id)::int detected
    FROM pb_aar_player_stats s JOIN pb_battles b ON b.id=s.battle_id LEFT JOIN pb_aar_scoreboard_meta m ON m.battle_id=s.battle_id
    WHERE s.guild_id=$1 ORDER BY b.starts_at DESC,s.battle_id,s.side,s.rank_in_side`);
      const query = String(q.q ?? '')
        .trim()
        .toLowerCase();
      const filtered = rows.filter(
        (r) =>
          !query ||
          [r.ign, r.port_name, r.guild_tag, r.player_key, r.battle_id].join(' ').toLowerCase().includes(query),
      );
      for (const r of filtered) {
        r.version = version(r);
        r.ambiguous = dict.get(r.side + ':' + r.ign_key) === null;
      }
      const all = suggestRows(filtered, known);
      const modes: Record<string, (r: any) => boolean> = {
        pending: needsReview,
        unknown: (r) => r.flags.includes('Unrecognized'),
        low: (r) => r.flags.some((f: string) => /agreement|confidence|disagreement/.test(f)),
        duplicates: (r) => r.flags.some((f: string) => /duplicate/i.test(f)),
        suggestions: (r) => !!r.suggestion,
        stats: (r) => r.flags.some((f: string) => /damage|K[/]D/i.test(f)),
        all: () => true,
      };
      const items = all.filter(Object.hasOwn(modes, q.filter) ? modes[q.filter] : modes.pending);
      const offset = Math.max(0, Number(q.offset) || 0);
      const actions =
        await data(`SELECT h.id,h.battle_id,h.kind,h.status,h.actor,h.created_at,h.summary,b.port_name FROM pb_ocr_history h
   JOIN pb_battles b ON b.id=h.battle_id WHERE h.guild_id=$1 AND h.status IN ('applied','preview') ORDER BY h.created_at DESC`);
      const members = await data(
        `SELECT user_id,coalesce(nullif(captain_name,''),display_name,username,user_id) name FROM member_profiles WHERE guild_id=$1 ORDER BY 2`,
      );
      return {
        items: items.slice(offset, offset + 40),
        total: items.length,
        aliases,
        known,
        members,
        metrics: reviewMetrics(actions.filter((a) => a.status === 'applied')),
        actions,
      };
    }),
  );
  app.get(
    base + '/crop/:id',
    handle(async (tx, req, res) => {
      if (!uuid.test(req.params.id)) throw invalid('Invalid row.');
      const r = (
        await tx.query(
          `SELECT i.bytes,s.ocr_evidence->'crop' crop FROM pb_aar_player_stats s JOIN pb_aar_images i ON i.battle_id=s.battle_id AND i.guild_id=s.guild_id AND i.id::text=s.ocr_evidence->'crop'->>'image' WHERE s.guild_id=$1 AND s.id=$2`,
          [guild, req.params.id],
        )
      ).rows[0];
      if (!r || createHash('sha256').update(r.bytes).digest('hex') !== r.crop.hash)
        return res.code(404).send({ message: 'Rescan for a current crop.' });
      const sharp = (await import('sharp')).default;
      const im = sharp(r.bytes, { limitInputPixels: 40000000 });
      const { width, height } = await im.metadata();
      const rect = r.crop.rect;
      const left = Math.floor(rect.left),
        top = Math.floor(rect.top);
      const w = Math.min(width - left, Math.ceil(rect.width)),
        h = Math.min(height - top, Math.ceil(rect.height));
      if (![left, top, w, h].every(Number.isInteger) || left < 0 || top < 0 || w < 1 || h < 1)
        throw invalid('Invalid crop.');
      return res
        .header('Cache-Control', 'private, no-store')
        .type('image/png')
        .send(
          await im
            .extract({ left, top, width: w, height: h })
            .resize({ width: 480, height: 96, fit: 'inside' })
            .png()
            .toBuffer(),
        );
    }),
  );
  app.post(
    base + '/correct',
    handle(async (tx, req) => {
      const { items = [], audit } = req.body ?? {};
      if (!Array.isArray(items) || (!items.length && !audit) || items.length > 50)
        throw invalid('Select up to 50 rows.');
      const groups = new Map<string, any[]>();
      for (const r of items) {
        if (!uuid.test(r?.id) || !uuid.test(r?.battleId)) throw invalid('Invalid row.');
        groups.set(r.battleId, [...(groups.get(r.battleId) ?? []), r]);
      }
      if (audit) {
        if (!uuid.test(audit.battleId)) throw invalid('Invalid battle.');
        if (!groups.has(audit.battleId)) groups.set(audit.battleId, []);
      }
      const ids = [];
      for (const key of [...groups.keys()].sort())
        ids.push(
          await correctRows(tx, guild, key, actor(req), groups.get(key)!, audit?.battleId === key ? audit : null),
        );
      return { ids, refresh: true };
    }, true),
  );
  app.post(
    base + '/history',
    handle(async (tx, req) => {
      const { mode, ids, allowLoss } = req.body ?? {};
      if (
        !['apply', 'undo', 'discard'].includes(mode) ||
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 100 ||
        ids.some((id) => !uuid.test(id))
      )
        throw invalid('Invalid history selection.');
      for (const id of [...ids].sort()) await transition(tx, guild, id, actor(req), mode, allowLoss === true);
      return { ok: true, refresh: mode !== 'discard' };
    }, true),
  );
}
