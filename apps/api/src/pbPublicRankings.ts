import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  computeBattlePerformanceScore,
  computeOverallRating,
  rankingPoints,
  mergeScoreboardParts,
  normalizePlayerGuildTag,
  extractIgnGuildTag,
  captainKey,
  type ExtractedScreenshot,
} from '@bom/shared';
import { evidence } from './pbOcrReview.js';
import { ratingTransaction } from './pbRankingPeriod.js';

export const submissionSchema = `
CREATE TABLE IF NOT EXISTS pb_public_images(
 id uuid PRIMARY KEY,submission uuid NOT NULL REFERENCES pb_public_submissions(id) ON DELETE CASCADE,
 guild_id text NOT NULL,position int NOT NULL,hash text NOT NULL,bytes bytea,extracted jsonb,UNIQUE(guild_id,hash)
);
CREATE INDEX IF NOT EXISTS pb_public_images_submission ON pb_public_images(submission);
`;
const regions = ['NA', 'EU', 'AS'];
const uuid = /^[a-f0-9-]{36}$/i;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const fail = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const queue = '/v1/wosb/rankings/submissions';
const publicPath = '/v1/public-rankings';
type Deps = {
  pool: Pool;
  guild: string;
  actor: (r: any) => string;
  ensure: () => Promise<void>;
  authorized: (r: any, res: any) => Promise<boolean>;
  externalTags: () => Promise<string[]>;
  refresh: () => Promise<unknown>;
  scan: (b: Buffer) => Promise<ExtractedScreenshot>;
  model: string;
};

// Only explicit external assignments or fleets confirmed in the submission queue can qualify.
// A prior friendly appearance always vetoes publication, including aliases and archived battles.
export async function publicBoard(pool: Pool, guild: string, region: string, tags: string[]) {
  const { rows } = await pool.query(
    `WITH names AS (
 SELECT s.*,coalesce(m.player_key,pb_captain_key(s.ign)) k,coalesce(m.display_name,s.ign) display,
 u.id submission,coalesce(u.region,'NA') region,m.alias_key
 FROM pb_aar_player_stats s LEFT JOIN pb_public_submissions u ON u.battle_id=s.battle_id AND u.guild_id=s.guild_id
 LEFT JOIN pb_captain_merges m ON m.guild_id=s.guild_id AND m.alias_key=pb_captain_key(s.ign) AND coalesce(u.region,'NA')='NA'
 WHERE s.guild_id=$1
 ), eligible AS (
 SELECT n.k FROM names n LEFT JOIN pb_player_guild_overrides o ON o.guild_id=n.guild_id AND o.player_key=n.k
 GROUP BY n.k HAVING bool_and((n.submission IS NOT NULL OR n.side='ENEMY')
 AND (o.guild_tag IS NULL OR o.guild_tag=ANY($3::text[]))
 AND (n.guild_tag IS NULL OR upper(n.guild_tag)=ANY($3::text[])))
 )
 SELECT DISTINCT ON (n.battle_id,n.k) n.battle_id,n.k,n.display,n.ign,n.side,n.rank_in_side,n.damage,n.kills,n.deaths,
 coalesce(o.guild_tag,CASE WHEN n.submission IS NOT NULL THEN n.guild_tag END) tag,
 (e.k IS NOT NULL) allowed,n.alias_key
 FROM names n JOIN pb_ranked_battles b ON b.id=n.battle_id AND b.guild_id=n.guild_id
 LEFT JOIN eligible e ON e.k=n.k LEFT JOIN pb_player_guild_overrides o ON o.guild_id=n.guild_id AND o.player_key=n.k AND n.region='NA'
 WHERE n.region=$2 ORDER BY n.battle_id,n.k,(n.alias_key IS NULL) DESC,n.rank_in_side,n.id`,
    [guild, region, tags],
  );
  const fleets = new Map<string, { count: number; dmg: number; kills: number }>();
  const captains = new Map<string, any[]>();
  for (const r of rows) {
    const id = r.battle_id + r.side;
    const f = fleets.get(id) ?? { count: 0, dmg: 0, kills: 0 };
    f.count++;
    f.dmg += r.damage;
    f.kills += r.kills;
    fleets.set(id, f);
    const list = captains.get(r.k) ?? [];
    list.push(r);
    captains.set(r.k, list);
  }
  const board = [];
  for (const list of captains.values()) {
    const { tag, display } = list[0];
    if (
      !tags.includes(tag) ||
      list.some(
        (r) =>
          !r.allowed ||
          r.tag !== tag ||
          [r.ign, r.display].some((n) => {
            const prefix = extractIgnGuildTag(n);
            return prefix && prefix !== tag;
          }),
      )
    )
      continue;
    const scores = list.map((r) => {
      const f = fleets.get(r.battle_id + r.side)!;
      return computeBattlePerformanceScore(
        { ...r, rankInSide: r.rank_in_side },
        { count: f.count, avgDamage: f.dmg / f.count, avgKills: f.kills / f.count },
      );
    });
    const total = (key: string) => list.reduce((sum, r) => sum + r[key], 0);
    board.push({
      name: display,
      guild: tag,
      points: rankingPoints(scores),
      battles: list.length,
      damage: total('damage'),
      kills: total('kills'),
      deaths: total('deaths'),
      grade: computeOverallRating(scores).rating,
    });
  }
  return board.sort(
    (a, b) => b.points - a.points || b.battles - a.battles || b.damage - a.damage || a.name.localeCompare(b.name),
  );
}

function details(body: any) {
  const { region, port, startsAt, left, right } = body ?? {};
  const time = Date.parse(startsAt);
  if (
    typeof startsAt !== 'string' ||
    !regions.includes(region) ||
    typeof port !== 'string' ||
    !port.trim() ||
    port.length > 80 ||
    !Number.isFinite(time) ||
    time > Date.now() + 60000 ||
    time < Date.UTC(2015, 0, 1)
  )
    throw fail('Check region, port and battle time.');
  const a = normalizePlayerGuildTag(left),
    b = normalizePlayerGuildTag(right);
  if (!a || !b || a === b) throw fail('Choose two different guilds.');
  return { region, port: port.trim(), time: new Date(time), a, b };
}

export function registerPublicRankings(app: any, d: Deps) {
  const { pool, guild } = d;
  const officer = async (req: any, res: any) => {
    if (!(await d.authorized(req, res))) return false;
    await d.ensure();
    return true;
  };
  app.get(publicPath, async (req: any, res: any) => {
    if (!regions.includes(req.query.region)) return res.code(400).send({});
    await d.ensure();
    return { players: await publicBoard(pool, guild, req.query.region, await d.externalTags()) };
  });
  app.post(publicPath, { bodyLimit: 12 * 1024 * 1024 }, async (req: any, res: any) => {
    await d.ensure();
    const { region, port, time, a, b } = details(req.body);
    const files = req.body.images;
    if (!Array.isArray(files) || files.length < 1 || files.length > 4) throw fail('Upload 1–4 screenshots.');
    const sharp = (await import('sharp')).default;
    const images: Buffer[] = [];
    let size = 0;
    for (const raw of files) {
      if (typeof raw !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(raw))
        throw fail('Invalid screenshot.');
      const input = Buffer.from(raw.split(',')[1], 'base64');
      size += input.length;
      if (size > 8 * 1024 * 1024) throw fail('Too large.', 413);
      try {
        const im = sharp(input, { limitInputPixels: 17000000, failOn: 'error' });
        const meta = await im.metadata();
        if (
          !['jpeg', 'png', 'webp'].includes(meta.format) ||
          meta.width < 400 ||
          meta.height < 200 ||
          (meta.pages ?? 1) > 1
        )
          throw fail('Invalid image.');
        const bytes = await im.rotate().webp({ quality: 97 }).toBuffer();
        if (bytes.length > 8388608) throw fail('Too large.');
        images.push(bytes);
      } catch {
        throw fail('Invalid screenshot.');
      }
    }
    await ratingTransaction(pool, guild, async (tx) => {
      const { rows } = await tx.query(
        "SELECT count(*)::int n FROM pb_public_submissions WHERE guild_id=$1 AND status='pending'",
        [guild],
      );
      if (rows[0].n >= 100) throw fail('Queue full.', 429);
      const id = randomUUID();
      await tx.query(
        'INSERT INTO pb_public_submissions(id,guild_id,region,port,starts_at,left_tag,right_tag) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [id, guild, region, port, time, a, b],
      );
      for (const [i, bytes] of images.entries()) {
        const orig = hash(Buffer.from(files[i].split(',')[1], 'base64'));
        const dup = await tx.query(
          'SELECT 1 FROM pb_aar_image_extractions WHERE guild_id=$1 AND image_hash=ANY($2::text[])',
          [guild, [orig, hash(bytes)]],
        );
        if (dup.rows.length) throw fail('Duplicate.', 409);
        const saved = await tx.query(
          'INSERT INTO pb_public_images(id,submission,guild_id,position,hash,bytes) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id',
          [randomUUID(), id, guild, i, hash(bytes), bytes],
        );
        if (!saved.rows.length) throw fail('Duplicate.', 409);
      }
    });
    return res.code(202).send({ ok: true });
  });
  app.get(queue, async (req: any, res: any) => {
    if (!(await officer(req, res))) return;
    const items = (
      await pool.query(
        `SELECT u.*,array_agg(i.id ORDER BY i.position) images FROM pb_public_submissions u
    JOIN pb_public_images i ON i.submission=u.id WHERE u.guild_id=$1 AND u.status='pending' GROUP BY u.id ORDER BY u.created_at`,
        [guild],
      )
    ).rows;
    return { items, tags: await d.externalTags() };
  });
  app.get(queue + '/image/:id', async (req: any, res: any) => {
    if (!(await officer(req, res))) return;
    if (!uuid.test(req.params.id)) throw fail('Invalid image.');
    const img = (
      await pool.query('SELECT bytes FROM pb_public_images WHERE guild_id=$1 AND id=$2', [guild, req.params.id])
    ).rows[0];
    if (!img?.bytes) return res.code(404).send({});
    return res.header('Cache-Control', 'private,no-store').type('image/webp').send(img.bytes);
  });
  app.post(queue + '/:id/:action', async (req: any, res: any) => {
    if (!(await officer(req, res))) return;
    const { id, action } = req.params;
    if (!uuid.test(id) || !['scan', 'approve', 'reject'].includes(action)) throw fail('Invalid review.');
    if (action === 'scan') {
      const files = (
        await pool.query(
          `SELECT i.* FROM pb_public_images i JOIN pb_public_submissions u ON u.id=i.submission
       WHERE u.guild_id=$1 AND u.id=$2 AND u.status='pending' ORDER BY position`,
          [guild, id],
        )
      ).rows;
      if (!files.length) throw fail('Already reviewed.', 409);
      for (const f of files)
        if (!f.extracted) {
          f.extracted = await d.scan(Buffer.from(f.bytes));
          await pool.query('UPDATE pb_public_images SET extracted=$2 WHERE id=$1 AND bytes IS NOT NULL', [
            f.id,
            JSON.stringify(f.extracted),
          ]);
        }
      return {
        preview: mergeScoreboardParts(files.map((f) => f.extracted)),
        complete: files.every((f) => f.extracted.isScoreboard),
      };
    }
    const tags = await d.externalTags();
    const actor = d.actor(req);
    await ratingTransaction(pool, guild, async (tx) => {
      const pending = await tx.query(
        "SELECT 1 FROM pb_public_submissions WHERE guild_id=$1 AND id=$2 AND status='pending' FOR UPDATE",
        [guild, id],
      );
      if (!pending.rows.length) throw fail('Already reviewed.', 409);
      if (action === 'reject') {
        await tx.query("UPDATE pb_public_submissions SET status='rejected',reviewed_at=now(),reviewer=$2 WHERE id=$1", [
          id,
          actor,
        ]);
        await tx.query('DELETE FROM pb_public_images WHERE submission=$1', [id]);
        return;
      }
      const { region, port, time, a, b } = details(req.body);
      if (!tags.includes(a) || !tags.includes(b)) throw fail('Only confirmed non-alliance guilds can be published.');
      const files = (
        await tx.query('SELECT * FROM pb_public_images WHERE submission=$1 ORDER BY position FOR UPDATE', [id])
      ).rows;
      if (!files.length || files.some((f) => !f.extracted?.isScoreboard))
        throw fail('Scan and check every screenshot before approval.');
      const board = mergeScoreboardParts(files.map((f) => f.extracted));
      if (!board?.left.length || !board.right.length) throw fail('Two readable fleets required.');
      const duplicate = await tx.query(
        `SELECT 1 FROM pb_public_submissions WHERE guild_id=$1 AND region=$2 AND status='approved' AND lower(port)=lower($3)
      AND abs(extract(epoch FROM (starts_at-$4::timestamptz)))<1800 AND left_tag IN ($5,$6) AND right_tag IN ($5,$6)`,
        [guild, region, port, time, a, b],
      );
      if (duplicate.rows.length) throw fail('Battle already approved.', 409);
      const battle = randomUUID();
      await tx.query(
        `INSERT INTO pb_battles(id,guild_id,port_key,port_name,team_size,attacker,defender,starts_at,status,signup_guild,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'FINISHED',$6,$9)`,
        [battle, guild, 'public-' + battle, port, Math.max(board.left.length, board.right.length), a, b, time, actor],
      );
      await tx.query(
        `UPDATE pb_public_submissions SET status='approved',reviewed_at=now(),reviewer=$2,battle_id=$3,region=$4,port=$5,starts_at=$6,left_tag=$7,right_tag=$8 WHERE id=$1`,
        [id, actor, battle, region, port, time, a, b],
      );
      const sources = files.map((f) => ({ img: { id: f.id }, hash: f.hash }));
      for (const f of files) {
        await tx.query(
          `INSERT INTO pb_aar_images(id,guild_id,battle_id,position,mime,bytes,created_by) VALUES($1,$2,$3,$4,'image/webp',$5,$6)`,
          [f.id, guild, battle, f.position, f.bytes, actor],
        );
        await tx.query(
          `INSERT INTO pb_aar_image_extractions(image_id,guild_id,battle_id,image_hash,status,is_scoreboard,provider,model,raw_json) VALUES($1,$2,$3,$4,'ok',true,'local-ocr',$5,$6)`,
          [f.id, guild, battle, f.hash, d.model, JSON.stringify(f.extracted)],
        );
      }
      await tx.query(
        `INSERT INTO pb_aar_scoreboard_meta(battle_id,guild_id,status,friendly_side,ally_count,enemy_count,enemy_guild_tag,images_fingerprint,parsed_at)
      VALUES($1,$2,'parsed','left',$3,$4,$5,$6,now())`,
        [
          battle,
          guild,
          board.left.length,
          board.right.length,
          b,
          hash(Buffer.from(files.map((f) => f.id + ':' + f.hash).join('|'))),
        ],
      );
      const seen = new Set<string>();
      for (const side of ['left', 'right'] as const)
        for (const row of board[side]) {
          const key = captainKey(row.ign);
          if (seen.has(key)) throw fail('The same name appears on both sides. Check the screenshots.');
          seen.add(key);
          const tag = side === 'left' ? a : b;
          const prefix = extractIgnGuildTag(row.ign);
          if (prefix && prefix !== tag) throw fail('Guild prefix conflicts with the selected fleet.');
          await tx.query(
            `INSERT INTO pb_aar_player_stats(id,battle_id,guild_id,side,ign,ign_key,player_key,guild_tag,rank_in_side,damage,kills,deaths,ocr_evidence)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              randomUUID(),
              battle,
              guild,
              side === 'left' ? 'ALLY' : 'ENEMY',
              row.ign,
              row.ignKey,
              key,
              tag,
              row.rankInSide,
              row.damage,
              row.kills,
              row.deaths,
              JSON.stringify(evidence(row.reads ?? [], sources, row, board[side].length)),
            ],
          );
        }
      await tx.query('UPDATE pb_public_images SET bytes=NULL,extracted=NULL WHERE submission=$1', [id]);
    });
    if (action === 'approve') await d.refresh();
    return { ok: true };
  });
}
