import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

// Keep the source tables available to AAR detail, OCR review and identity learning.
// A late upload belongs to the period of the battle, never the date of the upload.
export const periodSchema = `
CREATE TABLE IF NOT EXISTS pb_public_submissions(
 id uuid PRIMARY KEY,guild_id text NOT NULL,region text NOT NULL CHECK(region IN ('NA','EU','AS')),
 port text NOT NULL,starts_at timestamptz NOT NULL,left_tag text NOT NULL,right_tag text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),reviewer text,reviewed_at timestamptz,
 status text NOT NULL DEFAULT 'pending',battle_id uuid UNIQUE
);
CREATE TABLE IF NOT EXISTS pb_ranking_resets(
 id uuid PRIMARY KEY, guild_id text NOT NULL, actor text NOT NULL,
 starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 summary jsonb NOT NULL, previous_ratings jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS pb_ranking_period_idx ON pb_ranking_resets(guild_id,starts_at DESC);
CREATE TABLE IF NOT EXISTS pb_ranking_archived_battles(
 guild_id text NOT NULL,battle_id uuid NOT NULL, reset_id uuid NOT NULL REFERENCES pb_ranking_resets(id),
 PRIMARY KEY(guild_id,battle_id)
);
CREATE OR REPLACE VIEW pb_ranked_battles AS
 SELECT b.id,b.guild_id FROM pb_battles b
 LEFT JOIN (SELECT guild_id,max(starts_at) cutoff FROM pb_ranking_resets GROUP BY guild_id) p ON p.guild_id=b.guild_id
 WHERE b.status NOT IN ('CANCELLED','DELETED')
 AND (p.cutoff IS NULL OR b.starts_at>=p.cutoff OR EXISTS(SELECT 1 FROM pb_public_submissions u WHERE u.battle_id=b.id AND u.region<>'NA'))
 AND NOT EXISTS (SELECT 1 FROM pb_ranking_archived_battles a WHERE a.guild_id=b.guild_id AND a.battle_id=b.id);
CREATE TABLE IF NOT EXISTS pb_captain_merges(
 guild_id text NOT NULL, alias_key text NOT NULL, player_key text NOT NULL, display_name text NOT NULL,
 actor text NOT NULL, merged_at timestamptz DEFAULT now(), PRIMARY KEY(guild_id,alias_key),
 CHECK(alias_key<>player_key)
);
CREATE OR REPLACE VIEW pb_ranked_stats AS
 SELECT DISTINCT ON (s.guild_id,s.battle_id,coalesce(m.player_key,pb_captain_key(s.ign)))
 s.id,s.battle_id,s.guild_id,s.side,coalesce(m.display_name,s.ign) ign,s.ign raw_ign,s.ign_key,
 coalesce(m.player_key,pb_captain_key(s.ign)) player_key,s.guild_tag,s.rank_in_side,s.xp,s.damage,s.kills,s.deaths,
 s.ship_name,s.ship_rate,s.fleet_role,s.is_reporter,s.is_fleet_admiral,s.created_at,s.updated_at,u.id IS NOT NULL external_battle
 FROM pb_aar_player_stats s JOIN pb_ranked_battles b ON b.guild_id=s.guild_id AND b.id=s.battle_id
 LEFT JOIN pb_public_submissions u ON u.battle_id=s.battle_id
 LEFT JOIN pb_captain_merges m ON m.guild_id=s.guild_id AND m.alias_key=pb_captain_key(s.ign)
 WHERE coalesce(u.region,'NA')='NA'
 ORDER BY s.guild_id,s.battle_id,coalesce(m.player_key,pb_captain_key(s.ign)),
 (m.alias_key IS NULL) DESC,(s.ocr_verified<>'{}'::jsonb) DESC,s.rank_in_side,s.id;
`;

export async function ratingTransaction<T>(pool: Pool, guild: string, fn: (tx: PoolClient) => Promise<T>) {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('pb-ratings'),hashtext($1))", [guild]);
    const value = await fn(tx);
    await tx.query('COMMIT');
    return value;
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    tx.release();
  }
}

export async function periodPreview(db: Pick<PoolClient, 'query'>, guild: string) {
  return (
    await db.query(
      `SELECT
  (SELECT id FROM pb_ranking_resets WHERE guild_id=$1 ORDER BY starts_at DESC LIMIT 1) AS version,
  (SELECT max(starts_at) FROM pb_ranking_resets WHERE guild_id=$1) AS since,
  (SELECT count(DISTINCT battle_id)::int FROM pb_ranked_stats WHERE guild_id=$1) AS battles,
  (SELECT count(*)::int FROM pb_ranked_stats WHERE guild_id=$1) AS appearances,
  (SELECT count(*)::int FROM pb_player_ratings WHERE guild_id=$1) AS grades`,
      [guild],
    )
  ).rows[0];
}

export function registerRankingReset(
  app: any,
  opts: {
    pool: Pool;
    guildId: string;
    userId: (req: any) => string;
    requireAdmin: (req: any, reply: any) => Promise<any>;
    ensure: () => Promise<void>;
    notify: () => void;
  },
) {
  const { pool, guildId, requireAdmin } = opts;
  const path = '/v1/wosb/rankings/reset';
  app.get(path, async (req: any, reply: any) => {
    if (!(await requireAdmin(req, reply))) return;
    await opts.ensure();
    return periodPreview(pool, guildId);
  });
  app.post(path, async (req: any, reply: any) => {
    if (!(await requireAdmin(req, reply))) return;
    const actor = opts.userId(req);
    if (!actor || req.body?.confirmation !== 'RESET RANKINGS' || !req.body?.preview)
      return reply.code(400).send({ message: 'Preview and confirm this reset first.' });
    await opts.ensure();
    const reset = await ratingTransaction(pool, guildId, async (tx) => {
      await tx.query('LOCK TABLE pb_player_ratings IN SHARE ROW EXCLUSIVE MODE');
      const preview = await periodPreview(tx, guildId);
      if (['version', 'battles', 'appearances', 'grades'].some((k) => preview[k] !== req.body.preview[k])) return null;
      const id = randomUUID();
      const result = await tx.query(
        `INSERT INTO pb_ranking_resets(id,guild_id,actor,summary,previous_ratings)
     SELECT $1,$2,$3,$4,coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) FROM pb_player_ratings r WHERE guild_id=$2 RETURNING starts_at`,
        [id, guildId, actor, JSON.stringify(preview)],
      );
      // Even a wrongly future-dated AAR must stay archived if its date is edited.
      await tx.query(
        `INSERT INTO pb_ranking_archived_battles(guild_id,battle_id,reset_id)
    SELECT guild_id,id,$2 FROM pb_battles b WHERE guild_id=$1 AND
    NOT EXISTS(SELECT 1 FROM pb_public_submissions u WHERE u.battle_id=b.id AND u.region<>'NA') AND
    (status='FINISHED' OR EXISTS(SELECT 1 FROM pb_aar_player_stats s WHERE s.battle_id=b.id)
    OR EXISTS(SELECT 1 FROM pb_aar_images i WHERE i.battle_id=b.id))
    ON CONFLICT DO NOTHING`,
        [guildId, id],
      );
      await tx.query('DELETE FROM pb_player_ratings WHERE guild_id=$1', [guildId]);
      return { id, since: result.rows[0].starts_at };
    });
    if (!reset) return reply.code(409).send({ message: 'Rankings changed. Open a fresh preview before resetting.' });
    opts.notify();
    return reset;
  });
}
// Store flattened aliases. The selected destination wins a shared battle and conflicting settings.
export async function mergeCaptains(tx: PoolClient, guild: string, source: string, target: string, actor: string) {
  if (!source.startsWith('ign:') || !target.startsWith('ign:') || source === target) return false;
  const args = [guild, source, target];
  const rows = await tx.query(
    `SELECT player_key,max(ign) name FROM pb_ranked_stats WHERE guild_id=$1 AND player_key IN ($2,$3) GROUP BY player_key`,
    args,
  );
  if (rows.rows.length !== 2) return false;
  const name = rows.rows.find((r) => r.player_key === target).name;
  await tx.query(`UPDATE pb_captain_merges SET player_key=$3,display_name=$4 WHERE guild_id=$1 AND player_key=$2`, [
    ...args,
    name,
  ]);
  await tx.query(
    `INSERT INTO pb_captain_merges(guild_id,alias_key,player_key,display_name,actor) VALUES($1,$2,$3,$4,$5)`,
    [...args, name, actor],
  );
  for (const table of ['pb_player_guild_overrides', 'pb_player_ratings']) {
    await tx.query(
      `UPDATE ${table} SET player_key=$3 WHERE guild_id=$1 AND player_key=$2 AND NOT EXISTS
  (SELECT 1 FROM ${table} WHERE guild_id=$1 AND player_key=$3)`,
      args,
    );
    await tx.query(`DELETE FROM ${table} WHERE guild_id=$1 AND player_key=$2`, [guild, source]);
  }
  return true;
}
