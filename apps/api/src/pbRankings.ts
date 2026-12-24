import {registerPublicRankings,submissionSchema} from './pbPublicRankings.js';
import {periodSchema, ratingTransaction, registerRankingReset, mergeCaptains} from './pbRankingPeriod.js';
import { buildDictionary, dictionaryVersion, digest, evidence, journal, protectRows, readState, registerOcrReview, reviewSchema, summarize } from './pbOcrReview.js';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, many, oneOrNone, pool } from '@bom/db';
import { redis } from '@bom/redis';
import {
  applySPlusCalibration,
  battleOwnerGuildTag,
  buildTop10Leaderboards,
  cleanIgnDisplay,
  computeAnchoredRating,
  computeBattlePerformanceScore,
  computeOverallRating,
  computeSPlusCalibrationScale,
  determineFriendlySide,
  extractIgnGuildTag,
  rankingPoints, captainKey,
  mergeScoreboardParts,
  normalizeGuildTag,
  normalizeIgn,
  normalizePlayerGuildTag,
  portBattleSignupGuildTags,
  ratingToAnchorScore,
  resolveCatalogueGuild,

  type ExtractedScreenshot,
  type SideStatsSummary,
} from '@bom/shared';
import { AAR_MAX_IMAGES, decodeImage } from './pbAar.js';
import { extractAarScreenshot } from './pbAarVision.js';
import { LOCAL_OCR_MODEL_VERSION } from './pbAarOcr.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationPath = join(here, '../../../packages/db/migrations/138_pb_rankings_and_vision.sql');

let schemaReady: Promise<void> | null = null;
export async function ensureRankingsSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.query(await readFile(migrationPath, 'utf8'));
      await db.query(reviewSchema);
      await db.query(periodSchema);
      await db.query(submissionSchema);
      await db.query(`
        ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_anchor_score numeric(6,2);
        ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_battles_at_set integer;
        ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_set_at timestamptz;
        CREATE TABLE IF NOT EXISTS pb_player_guild_overrides (
          guild_id text NOT NULL,
          player_key text NOT NULL,
          guild_tag text NOT NULL,
          updated_by text,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (guild_id, player_key)
        );
        CREATE INDEX IF NOT EXISTS pb_player_guild_overrides_guild_tag_idx
          ON pb_player_guild_overrides(guild_id, guild_tag);
      `);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

function jsonVal<T = any>(v: any, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v);
    } catch {
      return fallback;
    }
  }
  return v;
}

function gameHourFromStartsAt(startsAt: any, offsetMinutes: number): number | null {
  if (!startsAt) return null;
  const ms = new Date(startsAt).getTime();
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms - (Number(offsetMinutes) || 0) * 60000);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(shifted);
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
  } catch {
    return shifted.getUTCHours();
  }
}

function shipLookupMap(ships: any[]) {
  const byKey = new Map<string, { name: string; rate: number | null }>();
  for (const s of ships ?? []) {
    const name = String(s?.name ?? '').trim();
    if (!name) continue;
    const rate = Number(s?.rate ?? s?.level);
    const info = { name, rate: Number.isInteger(rate) && rate >= 1 && rate <= 7 ? rate : null };
    byKey.set(normalizeIgn(name), info);
    if (s?.id) byKey.set(normalizeIgn(String(s.id)), info);
  }
  return byKey;
}

function resolveShipInfo(rawName: string | null | undefined, shipsByKey: Map<string, { name: string; rate: number | null }>) {
  const clean = cleanIgnDisplay(rawName ?? '');
  if (!clean) return { name: null as string | null, rate: null as number | null };
  const exact = shipsByKey.get(normalizeIgn(clean));
  if (exact) return exact;
  return { name: clean, rate: null as number | null };
}

function resolveEnemyInfo(
  battle: any,
  guilds: any[],
  diplomacyData: any,
): { enemyGuildTag: string | null; enemyFaction: string | null } {
  const ownerTag = battleOwnerGuildTag(battle, guilds);
  const friendlyTags = new Set(portBattleSignupGuildTags(guilds).map(normalizeGuildTag));
  friendlyTags.add(ownerTag);

  const candidates = [battle?.attacker, battle?.defender]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  let enemyRaw = '';
  for (const c of candidates) {
    const g = resolveCatalogueGuild(guilds, c);
    const t = normalizeGuildTag(g?.tag ?? c);
    if (t && !friendlyTags.has(t)) {
      enemyRaw = c;
      break;
    }
  }
  if (!enemyRaw) {
    for (const c of candidates) {
      const g = resolveCatalogueGuild(guilds, c);
      const t = normalizeGuildTag(g?.tag ?? c);
      if (t && t !== ownerTag) {
        enemyRaw = c;
        break;
      }
    }
  }
  if (!enemyRaw) return { enemyGuildTag: null, enemyFaction: null };

  const g = resolveCatalogueGuild(guilds, enemyRaw);
  const enemyGuildTag = String(g?.tag ?? enemyRaw).trim().toUpperCase().slice(0, 20) || null;
  const ref = g ? String(g.reference || g.tag || '') : enemyRaw;
  const factionOverride = diplomacyData?.guildFactions?.[ref] ?? diplomacyData?.guildFactions?.[enemyGuildTag ?? ''];
  const rawFaction = String(factionOverride ?? g?.faction ?? '').trim();
  return { enemyGuildTag, enemyFaction: rawFaction || null };
}


function guildOptions(guilds:any[]){
  return [...new Set(['BOM',...guilds.map(g=>normalizePlayerGuildTag(g.tag)),...portBattleSignupGuildTags(guilds).map(t=>normalizePlayerGuildTag(t))].filter((x):x is string=>!!x))].sort();
}

export async function recomputeAutoRatings(
  guildId: string,
  options: { forceManual?: boolean; onlyPlayerKeys?: string[] } = {},
) {
  await ensureRankingsSchema();
  return ratingTransaction(pool,guildId,async tx=>{
  const many=async<T,>(sql:string,args:any[])=> (await tx.query(sql,args)).rows as T[];
  const [rows, existing] = await Promise.all([
    many<any>(
      `SELECT s.battle_id, s.side, s.player_key, s.ign, s.damage, s.kills, s.deaths, s.rank_in_side,
              s.created_at AS stat_created_at, b.starts_at
       FROM pb_ranked_stats s
       LEFT JOIN pb_battles b ON b.id = s.battle_id
       WHERE s.guild_id=$1
       ORDER BY COALESCE(b.starts_at, s.created_at) ASC, s.created_at ASC`,
      [guildId],
    ),
    many<any>(
      `SELECT player_key, rating, source, auto_score, auto_battles,
              manual_anchor_score, manual_battles_at_set, manual_set_at, updated_at
       FROM pb_player_ratings WHERE guild_id=$1 AND player_key LIKE 'ign:%'`,
      [guildId],
    ),
  ]);


  // Side averages per battle so each battle score is normalized against that battle's peer fleet.
  const sideByBattle = new Map<string, SideStatsSummary>();
  const agg = new Map<string, { count: number; dmg: number; kills: number }>();
  for (const r of rows) {
    const cur = agg.get(r.battle_id+":"+r.side) ?? { count: 0, dmg: 0, kills: 0 };
    cur.count += 1;
    cur.dmg += Number(r.damage) || 0;
    cur.kills += Number(r.kills) || 0;
    agg.set(r.battle_id+":"+r.side, cur);
  }
  for (const [bid, a] of agg) {
    sideByBattle.set(bid, {
      count: a.count,
      avgDamage: a.dmg / Math.max(1, a.count),
      avgKills: a.kills / Math.max(1, a.count),
    });
  }

  const entriesByPlayer = new Map<string, Array<{ perf: number; at: number }>>();
  const namesByPlayer = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = String(r.player_key);
    const summary = sideByBattle.get(r.battle_id+":"+r.side) ?? { count: 1, avgDamage: 1, avgKills: 1 };
    const perf = computeBattlePerformanceScore(
      {
        damage: Number(r.damage) || 0,
        kills: Number(r.kills) || 0,
        deaths: Number(r.deaths) || 0,
        rankInSide: Number(r.rank_in_side) || 1,
      },
      summary,
    );
    const at = Date.parse(String(r.starts_at ?? r.stat_created_at ?? '')) || 0;
    const list = entriesByPlayer.get(key) ?? [];
    list.push({ perf, at });
    entriesByPlayer.set(key, list);

    const names = namesByPlayer.get(key) ?? new Set<string>();
    if (r.ign) names.add(String(r.ign));
    namesByPlayer.set(key, names);
  }

  const rawEntries = [...entriesByPlayer.entries()].map(([playerKey, entries]) => ({
    playerKey,
    entries,
    rawScore: computeOverallRating(entries.map((e) => e.perf)).score,
    names: [...(namesByPlayer.get(playerKey) ?? [])],
  }));
  const calibrationScale = computeSPlusCalibrationScale(
    rawEntries.map((e) => ({ rawScore: e.rawScore, battles: e.entries.length, names: e.names })),
  );
  const existingMap = new Map(existing.map((e) => [String(e.player_key), e]));

  let changed = 0;
  for (const item of rawEntries) {
    const { playerKey, entries } = item;
    if (options.onlyPlayerKeys && !options.onlyPlayerKeys.includes(playerKey)) continue;
    const { score: autoScore, rating: autoRating } = applySPlusCalibration(item.rawScore, calibrationScale);
    const prev = existingMap.get(playerKey);
    const hasManualAnchor = Boolean(
      prev &&
        !options.forceManual &&
        (prev.manual_anchor_score != null || prev.source === 'manual' || prev.source === 'legacy'),
    );

    let nextRating = autoRating;
    let nextScore = autoScore;
    let preserveManualCols = false;

    if (hasManualAnchor && prev) {
      const anchorScore =
        prev.manual_anchor_score != null ? Number(prev.manual_anchor_score) : ratingToAnchorScore(prev.rating);
      let postManualEntries: Array<{ perf: number; at: number }>;
      if (prev.manual_set_at != null) {
        const cutMs = Date.parse(String(prev.manual_set_at)) || 0;
        postManualEntries = entries.filter((e) => e.at > cutMs);
      } else if (prev.manual_battles_at_set != null) {
        postManualEntries = entries.slice(Math.max(0, Number(prev.manual_battles_at_set) || 0));
      } else {
        const cutMs = Date.parse(String(prev.updated_at ?? '')) || 0;
        postManualEntries = entries.filter((e) => e.at > cutMs);
      }

      if (postManualEntries.length === 0) {
        // No new OCR battles since manual adjustment yet: keep the officer's manual rating untouched.
        if (Number(prev.auto_score ?? -1) !== autoScore || Number(prev.auto_battles ?? 0) !== entries.length) {
          await tx.query(`UPDATE pb_player_ratings SET auto_score=$3, auto_battles=$4 WHERE guild_id=$1 AND player_key=$2`, [
            guildId,
            playerKey,
            autoScore,
            entries.length,
          ]);
        }
        continue;
      }

      // Further OCR battles arrived after the manual adjustment: calibrate and blend with manual anchor prior.
      const calibratedPostScores = postManualEntries.map((e) => applySPlusCalibration(e.perf, calibrationScale).score);
      const blended = computeAnchoredRating(anchorScore, calibratedPostScores, 2);
      nextRating = blended.rating;
      nextScore = blended.score;
      preserveManualCols = true;
    }

    if (
      prev &&
      prev.rating === nextRating &&
      prev.source === 'auto' &&
      Number(prev.auto_score ?? -1) === nextScore &&
      Number(prev.auto_battles ?? 0) === entries.length
    ) {
      continue;
    }

    await tx.query(
      `INSERT INTO pb_player_ratings(guild_id, player_key, rating, source, auto_score, auto_battles, updated_by, updated_at)
       VALUES($1, $2, $3, 'auto', $4, $5, 'aar-rankings', now())
       ON CONFLICT(guild_id, player_key) DO UPDATE SET
         rating=EXCLUDED.rating,
         source='auto',
         auto_score=EXCLUDED.auto_score,
         auto_battles=EXCLUDED.auto_battles,
         manual_anchor_score=CASE WHEN $6 THEN pb_player_ratings.manual_anchor_score ELSE NULL END,
         manual_battles_at_set=CASE WHEN $6 THEN pb_player_ratings.manual_battles_at_set ELSE NULL END,
         manual_set_at=CASE WHEN $6 THEN pb_player_ratings.manual_set_at ELSE NULL END,
         updated_by='aar-rankings',
         updated_at=now()`,
      [guildId, playerKey, nextRating, nextScore, entries.length, preserveManualCols],
    );
    changed++;
  }

  // Clear stale auto-only ratings if a player no longer has any parsed battles (never delete manual/legacy overrides).
  if (!options.onlyPlayerKeys) {
    for (const prev of existing) {
      if (prev.source === 'auto' && prev.manual_anchor_score == null && !entriesByPlayer.has(String(prev.player_key))) {
        await tx.query(
          `DELETE FROM pb_player_ratings WHERE guild_id=$1 AND player_key=$2 AND source='auto' AND manual_anchor_score IS NULL`,
          [guildId, prev.player_key],
        );
        changed++;
      }
    }
  }

  if (changed > 0) {
    void redis.publish('pb:live', JSON.stringify({ battleId: null, kind: 'ratings', at: Date.now() })).catch(() => {});
  }
  return { updated: changed, totalAutoPlayers: entriesByPlayer.size };
  });
}

const inFlightBattleParses = new Map<string, Promise<any>>();

export async function parseBattleAarScreenshots(
  guildId: string,
  battleId: string,
  opts: {
    force?: boolean;
    catalogue: () => Promise<any>;
    pbGuildCatalogue: (raw: any) => any[];
    flipSides?: boolean;
    preview?: boolean;
    actor?: string;
  },
) {
  const lockKey = `${guildId}:${battleId}`;
  const prev = inFlightBattleParses.get(lockKey) ?? Promise.resolve();
  const run = prev
    .catch(() => {})
    .then(() => parseBattleAarScreenshotsInner(guildId, battleId, opts));
  const tracked = run.finally(() => {
    if (inFlightBattleParses.get(lockKey) === tracked) inFlightBattleParses.delete(lockKey);
  });
  inFlightBattleParses.set(lockKey, tracked);
  return tracked;
}

async function parseBattleAarScreenshotsInner(
  guildId: string,
  battleId: string,
  opts: {
    force?: boolean;
    catalogue: () => Promise<any>;
    pbGuildCatalogue: (raw: any) => any[];
    flipSides?: boolean;
    preview?: boolean;
    actor?: string;
  },
) {
  await ensureRankingsSchema();
  const [battle, review, images] = await Promise.all([
    oneOrNone<any>('SELECT * FROM pb_battles WHERE guild_id=$1 AND id=$2', [guildId, battleId]),
    oneOrNone<any>('SELECT * FROM pb_battle_reviews WHERE guild_id=$1 AND battle_id=$2', [guildId, battleId]),
    many<any>('SELECT id, position, mime, bytes FROM pb_aar_images WHERE guild_id=$1 AND battle_id=$2 ORDER BY position, created_at, id', [guildId, battleId]),
  ]);
  if (!battle) return { status: 'missing_battle' };

  // A missing upload or failed detector must never clear a published scoreboard.
  if (!images.length) return {status:'no_images'};
  const hashes = images.map((img) => ({ img, hash: sha256(Buffer.from(img.bytes)) }));
  const fingerprint = sha256(hashes.map((x) => `${x.img.id}:${x.hash}`).join('|'));
  const [existingMeta, existingExtractions] = await Promise.all([
    oneOrNone<any>('SELECT * FROM pb_aar_scoreboard_meta WHERE battle_id=$1 AND guild_id=$2', [battleId, guildId]),
    many<any>('SELECT * FROM pb_aar_image_extractions WHERE battle_id=$1 AND guild_id=$2', [battleId, guildId]),
  ]);
  const hasStaleLocalOcr = existingExtractions.some(
    (e) => e.provider === 'local-ocr' && e.model !== LOCAL_OCR_MODEL_VERSION,
  );

  if (
    !opts.force &&
    !opts.flipSides &&
    !hasStaleLocalOcr &&
    existingMeta?.status === 'parsed' &&
    existingMeta?.images_fingerprint === fingerprint
  ) {
    return { status: 'cached' };
  }

  const baseline=await readState(pool,guildId,battleId);
  if (images.length !== baseline.images.length || images.some((img,i) =>
    baseline.images[i] !== img.id + ':' + createHash('md5').update(img.bytes).digest('hex')
  )) throw new Error('Battle images changed. Retry the scan.');
  const dictionary=await dictionaryVersion(pool,guildId);
  const writes:{sql:string;args:any[]}[]=[];
  const stage=(sql:string,args:any[])=>writes.push({sql,args});
  try {
    const extMap = new Map(existingExtractions.map((e) => [String(e.image_id), e]));
    const parts: ExtractedScreenshot[] = [];

    const identical=new Map<string,Awaited<ReturnType<typeof extractAarScreenshot>>>();
    for (const { img, hash } of hashes) {
      const cached = extMap.get(String(img.id));
      const cachedStaleLocal = cached?.provider === 'local-ocr' && cached?.model !== LOCAL_OCR_MODEL_VERSION;
      if (!opts.force && !cachedStaleLocal && cached && cached.image_hash === hash && cached.status === 'ok' && cached.raw_json) {
        parts.push(jsonVal<ExtractedScreenshot>(cached.raw_json, { isScoreboard: false }));
        continue;
      }
      const result=identical.get(hash)??await extractAarScreenshot(img.mime, Buffer.from(img.bytes));
      identical.set(hash,result);
      const { extracted, provider, model } = result;
      stage(
        `INSERT INTO pb_aar_image_extractions(image_id, guild_id, battle_id, image_hash, status, is_scoreboard, provider, model, raw_json, error, extracted_at)
         VALUES($1,$2,$3,$4,'ok',$5,$6,$7,$8::jsonb,NULL,now())
         ON CONFLICT(image_id) DO UPDATE SET image_hash=EXCLUDED.image_hash, status='ok', is_scoreboard=EXCLUDED.is_scoreboard, provider=EXCLUDED.provider, model=EXCLUDED.model, raw_json=EXCLUDED.raw_json, error=NULL, extracted_at=now()`,
        [img.id, guildId, battleId, hash, Boolean(extracted.isScoreboard), provider, model, JSON.stringify(extracted)],
      );
      parts.push(extracted);
    }

    // Re-uploading a screenshot must not give it a second vote.
    const seenHashes = new Set<string>();
    const sources = hashes.filter(({hash},i) => {
      if (!parts[i]?.isScoreboard || seenHashes.has(hash)) return false;
      seenHashes.add(hash);
      return true;
    });
    const merged = mergeScoreboardParts(sources.map(source => parts[hashes.indexOf(source)]));
    if (!merged || (!merged.left.length && !merged.right.length)) {
      if (baseline.stats.length || opts.preview) throw new Error('No scoreboard detected. Previous stats retained.');
      await db.query(`INSERT INTO pb_aar_scoreboard_meta(battle_id,guild_id,status) VALUES($1,$2,'no_scoreboard') ON CONFLICT DO NOTHING`,[battleId,guildId]);
      return {status:'no_scoreboard'};
    }

    const aliases=buildDictionary(await many<any>(`SELECT side,raw_key,raw_name,canonical,pb_captain_key(canonical) player_key,guild_tag FROM pb_ocr_aliases WHERE guild_id=$1 ORDER BY created_at DESC`,[guildId]));
    const [cfg, diplomacyRow, timerRow, cat, history, submitted] = await Promise.all([
      oneOrNone<any>('SELECT guild_catalog, game_time_offset_minutes FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
      oneOrNone<any>('SELECT data FROM wosb_diplomacy WHERE guild_id=$1', [guildId]),
      oneOrNone<any>('SELECT window_hour FROM pb_port_timers WHERE guild_id=$1 AND port_key=$2', [guildId, battle.port_key]),
      opts.catalogue(),
      many<any>(`SELECT pb_captain_key(ign) k FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id<>$2
        AND NOT EXISTS(SELECT 1 FROM pb_public_submissions u WHERE u.battle_id=pb_aar_player_stats.battle_id)
        GROUP BY pb_captain_key(ign) HAVING bool_and(side='ALLY')`,[guildId,battleId]),
      oneOrNone<any>('SELECT left_tag,right_tag FROM pb_public_submissions WHERE guild_id=$1 AND battle_id=$2',[guildId,battleId]),
    ]);

    const guilds = opts.pbGuildCatalogue(cfg?.guild_catalog);
    const diplomacyData = jsonVal<any>(diplomacyRow?.data, {});
    const { enemyGuildTag, enemyFaction } = resolveEnemyInfo(battle, guilds, diplomacyData);
    const shipsByKey = shipLookupMap(cat?.ships ?? []);
    const friendly=new Set(history.map(h=>h.k));
    const tags=new Set(portBattleSignupGuildTags(guilds).map(t=>t.toUpperCase()));
    const countKnown=(rows:typeof merged.left)=>rows.filter(r=>friendly.has(captainKey(r.ign))||tags.has(extractIgnGuildTag(r.ign)??'')).length;
    const leftMatchCount=countKnown(merged.left),rightMatchCount=countKnown(merged.right);

    const effectiveReviewResult = review?.result && review.result !== 'UNKNOWN' ? review.result : null;
    let friendlySide: 'left' | 'right';
    if (opts.flipSides && (existingMeta?.friendly_side === 'left' || existingMeta?.friendly_side === 'right')) {
      friendlySide = existingMeta.friendly_side === 'left' ? 'right' : 'left';
    } else if ((existingMeta?.friendly_side === 'left' || existingMeta?.friendly_side === 'right')) {
      friendlySide = existingMeta.friendly_side;
    } else {
      friendlySide = submitted ? "left" : determineFriendlySide(merged, { left: leftMatchCount, right: rightMatchCount }, effectiveReviewResult);
    }

    const allyList = friendlySide === 'left' ? merged.left : merged.right;
    const enemyList = friendlySide === 'left' ? merged.right : merged.left;

    const oldOverrideByKey = new Map(baseline.stats.map((o) => [`${o.side}:${o.ign_key}`, o]));

    const timerHour =
      gameHourFromStartsAt(battle.starts_at, Number(cfg?.game_time_offset_minutes ?? 60)) ??
      (existingMeta?.timer_hour != null ? Number(existingMeta.timer_hour) : null) ??
      (timerRow?.window_hour ?? null);
    const battleSizeLabel = battle.team_size ? `${battle.team_size}v${battle.team_size}` : `${Math.max(allyList.length, enemyList.length)}v${Math.max(allyList.length, enemyList.length)}`;
    const reporterKey = merged.reporterName ? normalizeIgn(merged.reporterName) : null;
    const reporterShipInfo = resolveShipInfo(merged.reporterShip, shipsByKey);
    const reporterShipByKey = new Map<string, { name: string | null; rate: number | null }>();
    for (const rs of merged.reporterShips ?? []) {
      const resolved = resolveShipInfo(rs.ship, shipsByKey);
      if (resolved.name && !reporterShipByKey.has(rs.nameKey)) {
        reporterShipByKey.set(rs.nameKey, resolved);
      }
    }
    const friendlyWon = (effectiveReviewResult ?? merged.outcome) === 'WIN';
    const hasAdmiralMedal = Boolean(merged.topMedal && /admiral/i.test(merged.topMedal));

    let unmatchedAllyCount = 0;

    const prepareRows = (list: typeof allyList, side: 'ALLY' | 'ENEMY') =>
      list.map((r, index) => {
        const isReporter = Boolean((reporterKey && r.ignKey === reporterKey) || (r.highlighted && side === 'ALLY'));
        const proof=evidence(r.reads??[],sources,r,list.length);
        const aliasKey=side+':'+r.ignKey;
        const alias=aliases.get(aliasKey);
        const tag=extractIgnGuildTag(r.ign);
        const conflict=aliases.has(aliasKey)&&(!alias||captainKey(alias.raw_name)!==captainKey(r.ign)||
          (alias.guild_tag&&tag&&alias.guild_tag!==tag)||list.some((o,j)=>j!==index&&
          (captainKey(o.ign)===alias.player_key||aliases.get(side+':'+o.ignKey)?.player_key===alias.player_key)));
        if(conflict) proof.flags.push('Conflicting aliases');
        const learned=conflict?null:alias;
        const playerKey=captainKey(learned?.canonical??r.ign);
        const old = oldOverrideByKey.get(`${side}:${r.ignKey}`);

        let shipName: string | null = old?.ship_name ?? null;
        let shipRate: number | null = old?.ship_rate != null ? Number(old.ship_rate) : null;
        if (!shipName) {
          const directRepShip = reporterShipByKey.get(r.ignKey) ?? (isReporter && reporterShipInfo.name ? reporterShipInfo : null);
          if (directRepShip?.name) {
            shipName = directRepShip.name;
            shipRate = directRepShip.rate;
          }
        }
        if (shipRate === null && side === 'ALLY' && battle.rate) {
          shipRate = Number(battle.rate);
        }

        const externalTag=submitted?((side==='ALLY')===(friendlySide==='left')?submitted.left_tag:submitted.right_tag):null;
        const guildTag=old?.guild_tag??tag??learned?.guild_tag??externalTag??(side==='ENEMY'?enemyGuildTag:null);

        const isFleetAdmiral =
          r.rankInSide === 1 &&
          ((side === 'ALLY' && (friendlyWon || (hasAdmiralMedal && isReporter))) ||
            (side === 'ENEMY' && !friendlyWon && ((effectiveReviewResult ?? merged.outcome) === 'LOSS')));

        return {
          id: randomUUID(),
          battleId,
          guildId,
          side,
          ign: learned?learned.canonical:r.ign,
          proof,
          verified:{},
          ignKey: r.ignKey,
          discordUserId: null as string|null,
          playerKey,
          guildTag,
          rankInSide: r.rankInSide,
          xp: 0,
          damage: r.damage,
          kills: r.kills,
          deaths: r.deaths,
          shipName,
          shipRate,
          fleetRole: old?.fleet_role??null,
          isReporter,
          isFleetAdmiral,
          matchMethod: learned?'manual_link':'unmatched',
          matchConfidence: learned?1:0,
        };
      });

    const prepared = [...prepareRows(allyList, 'ALLY'), ...prepareRows(enemyList, 'ENEMY')];

    const missing=protectRows(prepared,baseline.stats,!!opts.flipSides);
    for(const row of prepared){row.playerKey=captainKey(row.ign);row.discordUserId=null;}
    unmatchedAllyCount=prepared.filter(r=>r.side==='ALLY'&&!r.guildTag).length;
    const tx = await pool.connect();
    let committed = false;
    try {
      await tx.query('BEGIN');
      const current=await readState(tx,guildId,battleId,true);
      if(digest(current)!==digest(baseline)||dictionary!==await dictionaryVersion(tx,guildId))throw new Error('Battle or aliases changed during OCR. Retry the scan.');
      await tx.query('SAVEPOINT proposed');
      for(const w of writes)await tx.query(w.sql,w.args);
      await tx.query(
        `INSERT INTO pb_aar_scoreboard_meta(
           battle_id, guild_id, status, friendly_side, extracted_port_name, extracted_outcome,
           reporter_name, reporter_ship, top_medal, reward_gold, reward_xp, reward_medals, reward_war_points,
           ally_count, enemy_count, battle_size_label, enemy_guild_tag, enemy_faction, timer_hour,
           unmatched_ally_count, images_fingerprint, error, parsed_at, updated_at
         ) VALUES($1,$2,'parsed',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NULL,now(),now())
         ON CONFLICT(battle_id) DO UPDATE SET
           status='parsed', friendly_side=EXCLUDED.friendly_side, extracted_port_name=EXCLUDED.extracted_port_name,
           extracted_outcome=EXCLUDED.extracted_outcome, reporter_name=EXCLUDED.reporter_name, reporter_ship=EXCLUDED.reporter_ship,
           top_medal=EXCLUDED.top_medal, reward_gold=EXCLUDED.reward_gold, reward_xp=EXCLUDED.reward_xp,
           reward_medals=EXCLUDED.reward_medals, reward_war_points=EXCLUDED.reward_war_points,
           ally_count=EXCLUDED.ally_count, enemy_count=EXCLUDED.enemy_count, battle_size_label=EXCLUDED.battle_size_label,
           enemy_guild_tag=EXCLUDED.enemy_guild_tag, enemy_faction=EXCLUDED.enemy_faction, timer_hour=EXCLUDED.timer_hour,
           unmatched_ally_count=EXCLUDED.unmatched_ally_count, images_fingerprint=EXCLUDED.images_fingerprint,
           error=NULL, parsed_at=now(), updated_at=now()`,
        [
          battleId,
          guildId,
          friendlySide,
          merged.portName,
          merged.outcome,
          merged.reporterName,
          reporterShipInfo.name ?? merged.reporterShip,
          merged.topMedal,
          null,
          null,
          merged.rewards.medals,
          merged.rewards.warPoints,
          allyList.length,
          enemyList.length,
          battleSizeLabel,
          enemyGuildTag,
          enemyFaction,
          timerHour,
          unmatchedAllyCount,
          fingerprint,
        ],
      );

      await tx.query('DELETE FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id=$2', [guildId, battleId]);
      for (const row of prepared) {
        await tx.query(
          `INSERT INTO pb_aar_player_stats(
             id, battle_id, guild_id, side, ign, ign_key, discord_user_id, player_key, guild_tag,
             rank_in_side, xp, damage, kills, deaths, ship_name, ship_rate, fleet_role,
             is_reporter, is_fleet_admiral, match_method, match_confidence,ocr_evidence,ocr_verified
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
          [
            row.id,
            row.battleId,
            row.guildId,
            row.side,
            row.ign,
            row.ignKey,
            row.discordUserId,
            row.playerKey,
            row.guildTag,
            row.rankInSide,
            row.xp,
            row.damage,
            row.kills,
            row.deaths,
            row.shipName,
            row.shipRate,
            row.fleetRole,
            row.isReporter,
            row.isFleetAdmiral,
            row.matchMethod,
            row.matchConfidence, JSON.stringify(row.proof), JSON.stringify(row.verified),
          ],
        );
      }
      const proposed=await readState(tx,guildId,battleId);
      const changes=summarize(current,proposed);
      const preview=Boolean(opts.preview||missing.length||(!opts.flipSides&&changes.warnings.length));
      if(preview)await tx.query('ROLLBACK TO SAVEPOINT proposed');
      if(preview||current.stats.length){
        const id=await journal(tx,guildId,battleId,opts.actor??'system','scan',current,proposed,preview,undefined,
          {dictionary,blocked:missing.length>0,protectedNames:missing});
        if(preview){
          await tx.query('COMMIT'); committed=true;
          return {status:'preview',id,warnings:changes.warnings,protectedNames:missing};
        }
      }
      await tx.query('COMMIT');
      committed = true;
    } finally {
      if (!committed) await tx.query('ROLLBACK').catch(() => {});
      tx.release();
    }

    await recomputeAutoRatings(guildId);
    return { status: 'parsed', allyCount: allyList.length, enemyCount: enemyList.length, unmatchedAllyCount };
  } catch (err: any) {
    const message = String(err?.message ?? err).slice(0, 500);
    if (baseline.stats.length||opts.preview) return {status:'error',error:message};
    await db.query(
      `INSERT INTO pb_aar_scoreboard_meta(battle_id, guild_id, status, error, updated_at) VALUES($1,$2,'error',$3,now())
       ON CONFLICT(battle_id) DO UPDATE SET status='error', error=EXCLUDED.error, updated_at=now()`,
      [battleId, guildId, message],
    );
    return { status: 'error', error: message };
  }
}

export type RankingsDeps = {
  guildId: string;
  requireMember: (req: any, reply: any) => Promise<any>;
  pbManager: (req: any, reply: any) => Promise<boolean>;
  userId: (req: any) => string;
  isOfficer: (access: any, uid: string) => Promise<boolean>;
  catalogue: () => Promise<any>;
  pbGuildCatalogue: (raw: any) => any[];
  requireAdmin:(req:any,reply:any)=>Promise<any>;
  canReset:(uid:string)=>Promise<boolean>;
};

export function registerRankings(app: any, deps: RankingsDeps) {
  const { guildId, requireMember, pbManager, userId, isOfficer, catalogue, pbGuildCatalogue } = deps;
  registerRankingReset(app,{...deps,pool,ensure:ensureRankingsSchema,notify:()=>{
    void redis.publish('pb:live',JSON.stringify({battleId:null,kind:'ratings',at:Date.now()})).catch(()=>{});
  }});
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const okId = (v: any) => UUID.test(String(v ?? ''));

  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const backfillState = {
    running: false,
    totalBattles: 0,
    processedBattles: 0,
    failedBattles: 0,
    currentBattleId: null as string | null,
    lastStartedAt: null as string | null,
    lastFinishedAt: null as string | null,
    lastError: null as string | null,
  };

  function scheduleBattleParse(battleId: string, delayMs = 2000) {
    const prev = debounceTimers.get(battleId);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      debounceTimers.delete(battleId);
      void parseBattleAarScreenshots(guildId, battleId, {
        catalogue,
        pbGuildCatalogue,
      }).catch((err) => console.warn('[pb-rankings] parse failed', battleId, err));
    }, delayMs);
    t.unref?.();
    debounceTimers.set(battleId, t);
  }

  async function runBackfill(force = false,actor='system') {
    if (backfillState.running) return backfillState;
    backfillState.running = true;
    backfillState.processedBattles = 0;
    backfillState.failedBattles = 0;
    backfillState.lastStartedAt = new Date().toISOString();
    backfillState.lastFinishedAt = null;
    backfillState.lastError = null;
    try {
      await ensureRankingsSchema();
      const battles = await many<any>(
        force
          ? `SELECT DISTINCT i.battle_id, b.starts_at
             FROM pb_aar_images i JOIN pb_battles b ON b.id=i.battle_id AND b.status<>'DELETED'
             WHERE i.guild_id=$1 ORDER BY b.starts_at DESC NULLS LAST`
          : `SELECT DISTINCT i.battle_id, b.starts_at
             FROM pb_aar_images i
             JOIN pb_battles b ON b.id=i.battle_id AND b.status<>'DELETED'
             LEFT JOIN pb_aar_scoreboard_meta m ON m.battle_id=i.battle_id
             WHERE i.guild_id=$1 AND (
               m.battle_id IS NULL
               OR m.status IN ('pending','error')
               OR (NOT EXISTS (SELECT 1 FROM pb_ocr_history h WHERE h.guild_id=i.guild_id AND h.battle_id=i.battle_id AND h.kind='scan' AND h.status IN ('preview','discarded','undone') AND h.after_state->'cache' @> jsonb_build_array(jsonb_build_object('model',$2::text))) AND EXISTS (
                 SELECT 1 FROM pb_aar_image_extractions e
                 WHERE e.battle_id=i.battle_id AND e.provider='local-ocr' AND (e.model IS NULL OR e.model <> $2)
               ))
             )
             ORDER BY b.starts_at DESC NULLS LAST`,
        force ? [guildId] : [guildId, LOCAL_OCR_MODEL_VERSION],
      );
      backfillState.totalBattles = battles.length;
      for (const row of battles) {
        backfillState.currentBattleId = String(row.battle_id);
        const res = await parseBattleAarScreenshots(guildId, String(row.battle_id), {
          force, actor, preview:force||Boolean(await oneOrNone('SELECT 1 FROM pb_aar_player_stats WHERE guild_id=$1 AND battle_id=$2 LIMIT 1',[guildId,row.battle_id])),
          catalogue,
          pbGuildCatalogue,
        });
        backfillState.processedBattles++;
        if (res.status === 'error') {
          backfillState.failedBattles++;
          backfillState.lastError = res.error ?? 'Unknown vision error';
          if (res.error && /unavailable or rate-limited/i.test(res.error)) break;
        }
        // Brief yield between battles (longer when hitting remote AI vision APIs).
        const gapMs = String(process.env.BOM_AAR_OCR_ENGINE ?? 'auto').toLowerCase() === 'local' ? 300 : 1200;
        await new Promise((r) => setTimeout(r, gapMs));
      }
    } catch (err: any) {
      backfillState.lastError = String(err?.message ?? err).slice(0, 300);
    } finally {
      backfillState.running = false;
      backfillState.currentBattleId = null;
      backfillState.lastFinishedAt = new Date().toISOString();
    }
    return backfillState;
  }

  function startRankingsBackfill(force = false,actor='system') {
    if (!backfillState.running) void runBackfill(force,actor);
    return backfillState;
  }

  // Helper to aggregate filtered stats + attendance for both the main leaderboard and split views.
  async function queryRankings(q: any, officer: boolean) {
    await ensureRankingsSchema();
    const sideFilter = ['ALLY', 'ENEMY', 'ALL'].includes(String(q.side ?? 'ALLY').toUpperCase())
      ? String(q.side ?? 'ALLY').toUpperCase()
      : 'ALLY';

    const [statsRows, ratingsRows, guildOverridesRows, cfg] = await Promise.all([
      many<any>(
        `SELECT s.*,
                b.port_name, b.port_key, b.attacker, b.defender, b.starts_at, b.rate AS battle_rate, b.team_size,
                r.result AS battle_result,
                m.battle_size_label, m.enemy_guild_tag, m.enemy_faction, m.timer_hour, m.extracted_outcome
         FROM pb_ranked_stats s
         JOIN pb_battles b ON b.id=s.battle_id
         LEFT JOIN pb_battle_reviews r ON r.battle_id=s.battle_id
         LEFT JOIN pb_aar_scoreboard_meta m ON m.battle_id=s.battle_id
         WHERE s.guild_id=$1 AND b.status NOT IN ('CANCELLED','DELETED')`,
        [guildId],
      ),
      officer
        ? many<any>('SELECT player_key, rating, source, auto_score, auto_battles, manual_anchor_score FROM pb_player_ratings WHERE guild_id=$1', [guildId])
        : Promise.resolve([]),
      many<any>('SELECT player_key, guild_tag FROM pb_player_guild_overrides WHERE guild_id=$1', [guildId]),
      oneOrNone<any>('SELECT game_time_offset_minutes, guild_catalog FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
    ]);

    const offsetMinutes = Number(cfg?.game_time_offset_minutes ?? 60);
    const guilds = pbGuildCatalogue(cfg?.guild_catalog);
    const ratingMap = new Map(ratingsRows.map((r) => [String(r.player_key), r]));
    const guildOverrideMap = new Map(guildOverridesRows.map((o) => [String(o.player_key), String(o.guild_tag)]));

    // Build side totals per battle so filtered scores are still computed cleanly.
    const battleSideTotals = new Map<string, SideStatsSummary>();
    const sideSums = new Map<string, { count: number; dmg: number; kills: number }>();
    for (const s of statsRows) {
      const k = `${s.battle_id}:${s.side}`;
      const cur = sideSums.get(k) ?? { count: 0, dmg: 0, kills: 0 };
      cur.count += 1;
      cur.dmg += Number(s.damage) || 0;
      cur.kills += Number(s.kills) || 0;
      sideSums.set(k, cur);
    }
    for (const [k, v] of sideSums) {
      battleSideTotals.set(k, {
        count: v.count,
        avgDamage: v.dmg / Math.max(1, v.count),
        avgKills: v.kills / Math.max(1, v.count),
      });
    }

    const normalizedRows = statsRows.map((s) => {
      const timerHour = s.timer_hour != null ? Number(s.timer_hour) : gameHourFromStartsAt(s.starts_at, offsetMinutes);
      const sizeLabel = s.battle_size_label ?? (s.team_size ? `${s.team_size}v${s.team_size}` : null);
      const rate = s.ship_rate != null ? Number(s.ship_rate) : s.battle_rate != null ? Number(s.battle_rate) : null;
      const effectiveReview = s.battle_result && s.battle_result !== 'UNKNOWN' ? s.battle_result : null;
      const result = effectiveReview ?? s.extracted_outcome ?? null;
      const sideOutcome =
        result === 'DRAW'
          ? 'DRAW'
          : s.side === 'ALLY'
            ? result === 'WIN'
              ? 'WIN'
              : result === 'LOSS'
                ? 'LOSS'
                : null
            : result === 'WIN'
              ? 'LOSS'
              : result === 'LOSS'
                ? 'WIN'
                : null;
      const perf = computeBattlePerformanceScore(
        {
          damage: Number(s.damage) || 0,
          kills: Number(s.kills) || 0,
          deaths: Number(s.deaths) || 0,
          rankInSide: Number(s.rank_in_side) || 1,
        },
        battleSideTotals.get(`${s.battle_id}:${s.side}`) ?? { count: 1, avgDamage: 1, avgKills: 1 },
      );
      const effectiveGuildTag =
        guildOverrideMap.get(String(s.player_key)) ??
        s.guild_tag ??
        null;
      return {
        ...s,
        side:s.external_battle?"ENEMY":s.side,
        guild_tag: effectiveGuildTag,
        effectiveTimer: timerHour,
        effectiveSize: sizeLabel,
        effectiveRate: rate,
        sideOutcome,
        battleScore: perf,
      };
    });

    // Facets are computed for the selected side BEFORE applying slice filters so dropdowns stay populated.
    const sideScoped = sideFilter === 'ALL' ? normalizedRows : normalizedRows.filter((r) => r.side === sideFilter);
    const facetCount = (getter: (r: any) => string | number | null | undefined) => {
      const m = new Map<string, number>();
      for (const r of sideScoped) {
        const v = getter(r);
        if (v === null || v === undefined || v === '') continue;
        const k = String(v);
        m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    };

    const facets = {
      ships: facetCount((r) => r.ship_name),
      rates: facetCount((r) => r.effectiveRate).sort((a, b) => Number(a.value) - Number(b.value)),
      ports: facetCount((r) => r.port_name),
      sizes: facetCount((r) => r.effectiveSize).sort((a, b) => parseInt(a.value, 10) - parseInt(b.value, 10)),
      enemyGuilds: facetCount((r) => r.enemy_guild_tag),
      factions: facetCount((r) => r.enemy_faction),
      timers: facetCount((r) => r.effectiveTimer).sort((a, b) => Number(a.value) - Number(b.value)),
      roles: facetCount((r) => r.fleet_role),
      guilds: facetCount((r) => r.guild_tag),
    };

    const fShip = String(q.ship ?? '').trim().toLowerCase();
    const fRate = q.rate !== undefined && q.rate !== null && String(q.rate).trim() !== '' && Number.isFinite(Number(q.rate)) ? Number(q.rate) : null;
    const fPort = String(q.port ?? '').trim().toLowerCase();
    const fSize = String(q.size ?? '').trim().toLowerCase();
    const fEnemyGuild = String(q.enemyGuild ?? '').trim().toLowerCase();
    const fFaction = String(q.faction ?? '').trim().toLowerCase();
    const fTimer = q.timer !== undefined && q.timer !== null && String(q.timer).trim() !== '' && Number.isFinite(Number(q.timer)) ? Number(q.timer) : null;
    const fRole = String(q.role ?? '').trim().toLowerCase();
    const fGuild = String(q.guild ?? '').trim().toLowerCase();
    const fFrom = q.from ? Date.parse(String(q.from)) : NaN;
    const fTo = q.to ? Date.parse(String(q.to)) : NaN;
    const fQuery = String(q.q ?? '').trim().toLowerCase();
    const minBattles = Math.max(1, Number(q.minBattles ?? 1) || 1);

    const rowMatchesSlice = (r: any) => {
      if (fShip && String(r.ship_name ?? '').toLowerCase() !== fShip) return false;
      if (fRate !== null && (r.effectiveRate == null || Number(r.effectiveRate) !== fRate)) return false;
      if (fPort && String(r.port_name ?? '').toLowerCase() !== fPort) return false;
      if (fSize && String(r.effectiveSize ?? '').toLowerCase() !== fSize) return false;
      if (fEnemyGuild && String(r.enemy_guild_tag ?? '').toLowerCase() !== fEnemyGuild) return false;
      if (fFaction && String(r.enemy_faction ?? '').toLowerCase() !== fFaction) return false;
      if (fTimer !== null && (r.effectiveTimer == null || Number(r.effectiveTimer) !== fTimer)) return false;
      if (fRole && String(r.fleet_role ?? '').toLowerCase() !== fRole) return false;
      if (fGuild && String(r.guild_tag ?? '').toLowerCase() !== fGuild) return false;
      if (Number.isFinite(fFrom) && r.starts_at && Date.parse(r.starts_at) < fFrom) return false;
      if (Number.isFinite(fTo) && r.starts_at && Date.parse(r.starts_at) > fTo) return false;
      return true;
    };

    const filtered = sideScoped.filter(rowMatchesSlice);

    // Only scoreboard appearances count as ranking attendance.
    const attByPlayer = new Map<
      string,
      {
        battles: Set<string>;
        ports: Set<string>;
        timers: Set<number>;
        lastAt: number;
      }
    >();
    const touchAtt = (pKey: string, battleId: string, portName: string | null, timer: number | null, startsAt: any) => {
      const entry = attByPlayer.get(pKey) ?? {
        battles: new Set<string>(),
        ports: new Set<string>(),
        timers: new Set<number>(),
        lastAt: 0,
      };
      entry.battles.add(battleId);
      if (portName) entry.ports.add(portName);
      if (timer !== null && Number.isInteger(timer)) entry.timers.add(timer);
      const t = startsAt ? Date.parse(startsAt) : 0;
      if (Number.isFinite(t) && t > entry.lastAt) entry.lastAt = t;
      attByPlayer.set(pKey, entry);
    };

    for (const r of filtered) {
      touchAtt(String(r.player_key), String(r.battle_id), r.port_name, r.effectiveTimer, r.starts_at);
    }
    type PlayerAcc = {
      playerKey: string;
      side: 'ALLY' | 'ENEMY';
      igns: Set<string>;
      guildTags: Map<string, number>;
      ships: Map<string, number>;
      roles: Map<string, number>;
      battleIds: Set<string>;
      scores: number[];
      wins: number;
      losses: number;
      draws: number;
      totalDamage: number;
      bestDamage: number;
      totalXp: number;
      bestXp: number;
      totalKills: number;
      totalDeaths: number;
      rankSum: number;
      fleetAdmirals: number;
      lastBattleAt: number;
    };

    const playersMap = new Map<string, PlayerAcc>();
    const bumpMap = (m: Map<string, number>, k: string | null | undefined) => {
      if (!k) return;
      m.set(k, (m.get(k) ?? 0) + 1);
    };

    for (const r of filtered) {
      const pKey = String(r.player_key);
      let acc = playersMap.get(pKey);
      if (!acc) {
        acc = {
          playerKey: pKey,
          side: r.side,
          igns: new Set<string>(),
          guildTags: new Map(),
          ships: new Map(),
          roles: new Map(),
          battleIds: new Set(),
          scores: [],
          wins: 0,
          losses: 0,
          draws: 0,
          totalDamage: 0,
          bestDamage: 0,
          totalXp: 0,
          bestXp: 0,
          totalKills: 0,
          totalDeaths: 0,
          rankSum: 0,
          fleetAdmirals: 0,
          lastBattleAt: 0,
        };
        playersMap.set(pKey, acc);
      }
      acc.igns.add(String(r.ign));
      acc.igns.add(String(r.raw_ign));
      bumpMap(acc.guildTags, r.guild_tag);
      bumpMap(acc.ships, r.ship_name);
      bumpMap(acc.roles, r.fleet_role);
      acc.battleIds.add(String(r.battle_id));
      acc.scores.push(r.battleScore);
      if (r.sideOutcome === 'WIN') acc.wins++;
      else if (r.sideOutcome === 'LOSS') acc.losses++;
      else if (r.sideOutcome === 'DRAW') acc.draws++;
      const dmg = Number(r.damage) || 0;
      const xp = Number(r.xp) || 0;
      acc.totalDamage += dmg;
      if (dmg > acc.bestDamage) acc.bestDamage = dmg;
      acc.totalXp += xp;
      if (xp > acc.bestXp) acc.bestXp = xp;
      acc.totalKills += Number(r.kills) || 0;
      acc.totalDeaths += Number(r.deaths) || 0;
      acc.rankSum += Number(r.rank_in_side) || 0;
      if (r.is_fleet_admiral) acc.fleetAdmirals++;
      const ts = r.starts_at ? Date.parse(r.starts_at) : 0;
      if (Number.isFinite(ts) && ts > acc.lastBattleAt) acc.lastBattleAt = ts;
    }

    // Compute S+ benchmark calibration scale over unfiltered fleet data to match stored ratings.
    const benchmark = new Map<string, { scores: number[]; names: Set<string> }>();
    for (const r of normalizedRows) {
      const k=String(r.player_key);
      let entry = benchmark.get(k);
      if (!entry) {
        entry = { scores: [], names: new Set<string>() };
        benchmark.set(k, entry);
      }
      entry.scores.push(r.battleScore);
      if (r.ign) entry.names.add(String(r.ign));
    }
    const fleetScale = computeSPlusCalibrationScale(
      [...benchmark.values()].map((e) => ({
        rawScore: computeOverallRating(e.scores).score,
        battles: e.scores.length,
        names: [...e.names],
      })),
    );

    const topOf = (m: Map<string, number>) => {
      let best: string | null = null;
      let max = -1;
      for (const [k, v] of m) {
        if (v > max) {
          max = v;
          best = k;
        }
      }
      return best;
    };

    let leaderboard = [...playersMap.values()].map((acc) => {
      const ratingRow = officer ? ratingMap.get(acc.playerKey) : null;
      const battles = acc.scores.length;
      const att = attByPlayer.get(acc.playerKey);
      const pbAttended = Math.max(battles, att?.battles.size ?? 0);
      const { score: rawScore } = computeOverallRating(acc.scores);
      const calibrated = applySPlusCalibration(rawScore, fleetScale);
      const overallScore = calibrated.score;
      const decided = acc.wins + acc.losses;
      const displayName=[...acc.igns][0]||acc.playerKey;
      const topTag=topOf(acc.guildTags);
      const overrideTag=guildOverrideMap.get(acc.playerKey);

      return {
        playerKey: acc.playerKey,
        name: displayName,
        ignAliases: [...acc.igns],
        side: acc.side,
        manualGuildTag:overrideTag, rank:0, points:rankingPoints(acc.scores),
        guildTag:overrideTag??topTag,
        rating: officer ? (ratingRow?.rating ?? calibrated.rating) : undefined,
        ratingSource: officer ? (ratingRow?.source === 'manual' ? 'manual' : battles > 0 ? 'auto' : ratingRow?.source ?? null) : undefined,
        score: battles > 0 ? overallScore : 0,
        battles,
        wins: acc.wins,
        losses: acc.losses,
        draws: acc.draws,
        winRate: decided > 0 ? Math.round((acc.wins / decided) * 1000) / 10 : null,
        totalDamage: acc.totalDamage,
        avgDamage: battles > 0 ? Math.round(acc.totalDamage / battles) : 0,
        bestDamage: acc.bestDamage,
        totalXp: acc.totalXp,
        avgXp: battles > 0 ? Math.round(acc.totalXp / battles) : 0,
        bestXp: acc.bestXp,
        totalKills: acc.totalKills,
        totalDeaths: acc.totalDeaths,
        kdRatio: Math.round((acc.totalKills / Math.max(1, acc.totalDeaths)) * 100) / 100,
        avgRank: battles > 0 ? Math.round((acc.rankSum / battles) * 10) / 10 : null,
        fleetAdmirals: acc.fleetAdmirals,
        topShip: topOf(acc.ships),
        topRole: topOf(acc.roles),
        attendance: {
          pbAttended,
          uniquePorts: att?.ports.size ?? 0,
          uniqueTimers: att?.timers.size ?? 0,
          portsList: [...(att?.ports ?? [])].sort(),
          timersList: [...(att?.timers ?? [])].sort((a, b) => a - b),
          lastBattleAt: Math.max(acc.lastBattleAt, att?.lastAt ?? 0)
            ? new Date(Math.max(acc.lastBattleAt, att?.lastAt ?? 0)).toISOString()
            : null,
        },
      };
    });

    leaderboard.sort((a,b)=>b.points-a.points||b.battles-a.battles||b.totalDamage-a.totalDamage||a.playerKey.localeCompare(b.playerKey))
      .forEach((p,i)=>p.rank=i+1);
    if (fQuery) {
      leaderboard = leaderboard.filter((p) =>
        `${p.name} ${p.ignAliases.join(' ')} ${p.guildTag ?? ''} ${p.topShip ?? ''}`
          .toLowerCase()
          .includes(fQuery),
      );
    }
    if (minBattles > 1) {
      leaderboard = leaderboard.filter((p) => p.battles >= minBattles || p.attendance.pbAttended >= minBattles);
    }

    const sortKey = String(q.sort ?? 'score');
    leaderboard.sort((a, b) => {
      switch (sortKey) {
        case 'attendance':
          return b.attendance.pbAttended - a.attendance.pbAttended || b.attendance.uniquePorts - a.attendance.uniquePorts || b.score - a.score;
        case 'damage':
          return b.avgDamage - a.avgDamage || b.totalDamage - a.totalDamage;
        case 'totalDamage':
          return b.totalDamage - a.totalDamage;
        case 'kills':
          return b.totalKills - a.totalKills || b.kdRatio - a.kdRatio;
        case 'kd':
          return b.kdRatio - a.kdRatio || b.totalKills - a.totalKills;
        case 'winRate':
          return (b.winRate ?? -1) - (a.winRate ?? -1) || b.battles - a.battles;
        case 'battles':
          return b.battles - a.battles || b.score - a.score;
        default:
          return a.rank-b.rank;
      }
    });

    // Split breakdowns across Ship, Rate, Port, Battle Size, Enemy Guild, Faction, Timer.
    const buildSplit = (labelGetter: (r: any) => string | null, sortNumeric = false) => {
      const m = new Map<
        string,
        {
          key: string;
          label: string;
          battles: Set<string>;
          players: Set<string>;
          entries: number;
          winBattles: Set<string>;
          lossBattles: Set<string>;
          totalDamage: number;
          totalXp: number;
          totalKills: number;
          totalDeaths: number;
          scoreSum: number;
        }
      >();
      for (const r of filtered) {
        const key = labelGetter(r);
        if (!key) continue;
        let g = m.get(key);
        if (!g) {
          g = {
            key,
            label: key,
            battles: new Set(),
            players: new Set(),
            entries: 0,
            winBattles: new Set(),
            lossBattles: new Set(),
            totalDamage: 0,
            totalXp: 0,
            totalKills: 0,
            totalDeaths: 0,
            scoreSum: 0,
          };
          m.set(key, g);
        }
        const bid = String(r.battle_id);
        g.battles.add(bid);
        g.players.add(String(r.player_key));
        g.entries++;
        if (r.sideOutcome === 'WIN') g.winBattles.add(bid);
        else if (r.sideOutcome === 'LOSS') g.lossBattles.add(bid);
        g.totalDamage += Number(r.damage) || 0;
        g.totalXp += Number(r.xp) || 0;
        g.totalKills += Number(r.kills) || 0;
        g.totalDeaths += Number(r.deaths) || 0;
        g.scoreSum += r.battleScore;
      }
      return [...m.values()]
        .map((g) => ({
          key: g.key,
          label: g.label,
          battles: g.battles.size,
          uniquePlayers: g.players.size,
          entries: g.entries,
          wins: g.winBattles.size,
          losses: g.lossBattles.size,
          avgDamage: Math.round(g.totalDamage / Math.max(1, g.entries)),
          avgXp: Math.round(g.totalXp / Math.max(1, g.entries)),
          totalKills: g.totalKills,
          totalDeaths: g.totalDeaths,
          kdRatio: Math.round((g.totalKills / Math.max(1, g.totalDeaths)) * 100) / 100,
          avgScore: Math.round((g.scoreSum / Math.max(1, g.entries)) * 10) / 10,
        }))
        .sort((a, b) =>
          sortNumeric
            ? parseInt(a.key, 10) - parseInt(b.key, 10)
            : b.battles - a.battles || b.avgDamage - a.avgDamage,
        );
    };

    const splits = {
      ship: buildSplit((r) => r.ship_name ?? null),
      rate: buildSplit((r) => (r.effectiveRate != null ? String(r.effectiveRate) : null), true),
      port: buildSplit((r) => r.port_name ?? null),
      size: buildSplit((r) => r.effectiveSize ?? null, true),
      enemyGuild: buildSplit((r) => r.enemy_guild_tag ?? null),
      faction: buildSplit((r) => r.enemy_faction ?? null),
      timer: buildSplit((r) => (r.effectiveTimer != null ? String(r.effectiveTimer).padStart(2, '0') : null), true),
    };

    const top10 = buildTop10Leaderboards(leaderboard);
    const totalBattlesCount = new Set(filtered.map((r) => String(r.battle_id))).size;
    return {
      officer,
      side: sideFilter,
      leaderboard,
      top10,
      splits,
      facets,
      guildOptions:guildOptions(guilds),
      backfill: backfillState,
      summary: {
        battlesParsed: totalBattlesCount,
        playersTracked: leaderboard.length,
        totalAppearances: filtered.length,
        totalDamage: filtered.reduce((a, r) => a + (Number(r.damage) || 0), 0),
        totalKills: filtered.reduce((a, r) => a + (Number(r.kills) || 0), 0),
      },
    };
  }

  app.get('/v1/wosb/rankings', async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    const officer = !access.pbOnly && !access.allianceOnly && await isOfficer(access, userId(req));
    const data=await queryRankings(req.query??{},officer);
    const period=await oneOrNone<any>('SELECT max(starts_at) since FROM pb_ranking_resets WHERE guild_id=$1',[guildId]);
    return {...data,since:period?.since,canReset:officer && await deps.canReset(userId(req))};
  });

  app.get('/v1/wosb/rankings/player/:playerKey', async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    await ensureRankingsSchema();
    const officer = !access.pbOnly && !access.allianceOnly && await isOfficer(access, userId(req));
    const playerKey = String(req.params.playerKey ?? '').trim();
    if (!playerKey) return reply.code(400).send({ error: 'invalid_player' });

    const [rows, ratingRow, guildOverrideRow, cfg] = await Promise.all([
      many<any>(
        `SELECT s.*, b.port_name, b.attacker, b.defender, b.starts_at, b.rate AS battle_rate, b.team_size,
                r.result AS battle_result, m.battle_size_label, m.enemy_guild_tag, m.enemy_faction, m.timer_hour, m.extracted_outcome
         FROM pb_ranked_stats s
         JOIN pb_battles b ON b.id=s.battle_id
         LEFT JOIN pb_battle_reviews r ON r.battle_id=s.battle_id
         LEFT JOIN pb_aar_scoreboard_meta m ON m.battle_id=s.battle_id
         WHERE s.guild_id=$1 AND s.player_key=$2
         ORDER BY b.starts_at DESC NULLS LAST`,
        [guildId, playerKey],
      ),
      officer ? oneOrNone<any>('SELECT rating, source, auto_score, auto_battles FROM pb_player_ratings WHERE guild_id=$1 AND player_key=$2', [guildId, playerKey]) : Promise.resolve(null),
      oneOrNone<any>('SELECT guild_tag FROM pb_player_guild_overrides WHERE guild_id=$1 AND player_key=$2', [guildId, playerKey]),
      oneOrNone<any>('SELECT game_time_offset_minutes FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
    ]);
    if (!rows.length) return reply.code(404).send({ error: 'player_not_found' });

    const offsetMinutes = Number(cfg?.game_time_offset_minutes ?? 60);
    const history = rows.map((r) => ({
      id: r.id,
      battleId: r.battle_id,
      portName: r.port_name,
      attacker: r.attacker,
      defender: r.defender,
      startsAt: r.starts_at,
      result: (r.battle_result && r.battle_result !== 'UNKNOWN' ? r.battle_result : null) ?? r.extracted_outcome ?? null,
      side: r.external_battle?"ENEMY":r.side,
      ign: r.ign,
      guildTag: guildOverrideRow?.guild_tag ?? r.guild_tag ?? null,
      rankInSide: Number(r.rank_in_side),
      xp: Number(r.xp),
      damage: Number(r.damage),
      kills: Number(r.kills),
      deaths: Number(r.deaths),
      shipName: r.ship_name,
      shipRate: r.ship_rate ?? r.battle_rate ?? null,
      fleetRole: r.fleet_role,
      battleSize: r.battle_size_label ?? (r.team_size ? `${r.team_size}v${r.team_size}` : null),
      enemyGuild: r.enemy_guild_tag,
      enemyFaction: r.enemy_faction,
      timerHour: r.timer_hour ?? gameHourFromStartsAt(r.starts_at, offsetMinutes),
      isFleetAdmiral: Boolean(r.is_fleet_admiral),
    }));

    return {
      officer,
      playerKey,
      name:rows[0].ign,
      guildTag: guildOverrideRow?.guild_tag ?? rows[0]?.guild_tag ?? null,
      ignAliases: [...new Set(rows.flatMap((r) => [r.ign,r.raw_ign]))],
      rating: officer ? ratingRow?.rating ?? null : undefined,
      ratingSource: officer ? ratingRow?.source ?? null : undefined,
      autoScore: officer && ratingRow?.auto_score != null ? Number(ratingRow.auto_score) : undefined,
      history,
      attendance: history.map(r=>({...r,outcome:"Reported"})),
    };
  });

  app.post('/v1/wosb/rankings/backfill', async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    if (access.allianceOnly || access.pbOnly || !await isOfficer(access, userId(req))) return reply.code(403).send({ error: 'pb_officer_required' });
    const force = Boolean(req.body?.force);
    return { ok: true, backfill: startRankingsBackfill(force,userId(req)) };
  });

  app.post('/v1/wosb/rankings/recalculate-ratings', async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    if (access.allianceOnly || access.pbOnly || !await isOfficer(access, userId(req))) return reply.code(403).send({ error: 'pb_officer_required' });
    const forceManual = Boolean(req.body?.overrideManual);
    const res = await recomputeAutoRatings(guildId, { forceManual });
    return { ok: true, ...res };
  });

  app.get('/v1/wosb/port-battles/:id/aar/scoreboard', async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    const battleId = String(req.params.id);
    if (!okId(battleId)) return reply.code(400).send({ error: 'invalid_battle' });
    await ensureRankingsSchema();
    const officer = await isOfficer(access, userId(req));
    if (!officer) {
      if (access.pbOnly) {
        if (!(await pbManager(req, reply))) return;
      } else {
        const rev = await oneOrNone<any>("SELECT r.report_submitted_at FROM pb_battle_reviews r JOIN pb_battles b ON b.id=r.battle_id AND b.status<>'DELETED' WHERE r.guild_id=$1 AND r.battle_id=$2", [guildId, battleId]);
        if (!rev?.report_submitted_at) {
          return reply.code(404).send({ error: 'aar_not_written', message: 'No report has been written for this battle yet.' });
        }
      }
    }

    const [meta, rows, cat] = await Promise.all([
      oneOrNone<any>('SELECT * FROM pb_aar_scoreboard_meta WHERE guild_id=$1 AND battle_id=$2', [guildId, battleId]),
      many<any>(
        `SELECT s.*,pb_captain_key(s.ign) captain_key
         FROM pb_aar_player_stats s
         WHERE s.guild_id=$1 AND s.battle_id=$2
         ORDER BY s.side ASC, s.rank_in_side ASC`,
        [guildId, battleId],
      ),
      catalogue(),
    ]);

    const formatRow = (r: any) => ({
      id: r.id,
      side: r.side,
      ign: r.ign,
      ignKey: r.ign_key,
      playerKey:r.captain_key,

      guildTag: r.guild_tag,
      rankInSide: Number(r.rank_in_side),
      xp: Number(r.xp),
      damage: Number(r.damage),
      kills: Number(r.kills),
      deaths: Number(r.deaths),
      shipName: r.ship_name,
      shipRate: r.ship_rate != null ? Number(r.ship_rate) : null,
      fleetRole: r.fleet_role,
      isReporter: Boolean(r.is_reporter),
      isFleetAdmiral: Boolean(r.is_fleet_admiral),
      matchMethod: r.match_method,
    });

    return {
      officer,
      meta: meta
        ? {
            status: meta.status,
            friendlySide: meta.friendly_side,
            portName: meta.extracted_port_name,
            outcome: meta.extracted_outcome,
            reporterName: meta.reporter_name,
            reporterShip: meta.reporter_ship,
            topMedal: meta.top_medal,
            rewards: {
              gold: meta.reward_gold,
              xp: meta.reward_xp,
              medals: meta.reward_medals,
              warPoints: meta.reward_war_points,
            },
            allyCount: Number(meta.ally_count),
            enemyCount: Number(meta.enemy_count),
            battleSize: meta.battle_size_label,
            enemyGuild: meta.enemy_guild_tag,
            enemyFaction: meta.enemy_faction,
            timerHour: meta.timer_hour,
            unmatchedAllyCount: Number(meta.unmatched_ally_count),
            error: meta.error,
            parsedAt: meta.parsed_at,
          }
        : null,
      allyRows: rows.filter((r) => r.side === 'ALLY').map(formatRow),
      enemyRows: rows.filter((r) => r.side === 'ENEMY').map(formatRow),
      shipOptions: (cat?.ships ?? []).map((s: any) => ({ name: String(s.name), rate: Number(s.rate ?? s.level) || null })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
    };
  });

  const requireOfficer = async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return false;
    if (await isOfficer(access, userId(req))) return true;
    reply.code(403).send({ error: 'pb_officer_required', message: 'Only Port Battle Officers can modify scoreboards.' });
    return false;
  };

  app.post('/v1/wosb/port-battles/:id/aar/rescan', async (req: any, reply: any) => {
    if (!await requireOfficer(req, reply)) return;
    const battleId = String(req.params.id);
    if (!okId(battleId)) return reply.code(400).send({ error: 'invalid_battle' });
    const res = await parseBattleAarScreenshots(guildId, battleId, {
      force: true,actor:userId(req),
      catalogue,
      pbGuildCatalogue,
    });
    return res;
  });

  app.post('/v1/wosb/port-battles/:id/aar/flip-sides', async (req: any, reply: any) => {
    if (!await requireOfficer(req, reply)) return;
    const battleId = String(req.params.id);
    if (!okId(battleId)) return reply.code(400).send({ error: 'invalid_battle' });
    const res = await parseBattleAarScreenshots(guildId, battleId, {
      force: false,
      flipSides: true,actor:userId(req),
      catalogue,
      pbGuildCatalogue,
    });
    return res;
  });

  app.patch('/v1/wosb/port-battles/:id/aar/player/:statId', async (req: any, reply: any) => {
    if (!await requireOfficer(req, reply)) return;
    const battleId = String(req.params.id);
    const statId = String(req.params.statId);
    if (!okId(battleId) || !okId(statId)) return reply.code(400).send({ error: 'invalid_id' });
    await ensureRankingsSchema();
    const b = req.body ?? {};
    const cat = await catalogue();
    const shipsByKey = shipLookupMap(cat?.ships ?? []);

    const updates: string[] = [];
    const vals: any[] = [guildId, battleId, statId];
    if ('shipName' in b) {
      const sInfo = resolveShipInfo(b.shipName, shipsByKey);
      vals.push(sInfo.name);
      updates.push(`ship_name=$${vals.length}`);
      if (!('shipRate' in b)) {
        if (sInfo.name === null) {
          updates.push('ship_rate=NULL');
        } else if (sInfo.rate !== null) {
          vals.push(sInfo.rate);
          updates.push(`ship_rate=$${vals.length}`);
        }
      }
    }
    if ('shipRate' in b) {
      const rate = b.shipRate === null || b.shipRate === '' ? null : Number(b.shipRate);
      if (rate !== null && !(Number.isInteger(rate) && rate >= 1 && rate <= 7)) return reply.code(400).send({ error: 'invalid_rate' });
      vals.push(rate);
      updates.push(`ship_rate=$${vals.length}`);
    }
    if ('guildTag' in b) {
      const gt = b.guildTag ? String(b.guildTag).trim().toUpperCase().slice(0, 20) : null;
      vals.push(gt);
      updates.push(`guild_tag=$${vals.length}`);
    }
    for (const [k, col] of [
      ['xp', 'xp'],
      ['damage', 'damage'],
      ['kills', 'kills'],
      ['deaths', 'deaths'],
    ] as const) {
      if (k in b) {
        const n = Math.min(2_147_483_647, Math.max(0, Math.round(Number(b[k]) || 0)));
        vals.push(n);
        updates.push(`${col}=$${vals.length}`);
      }
    }
    if (!updates.length) return reply.code(400).send({ error: 'nothing_to_update' });
    const protectedFields:Record<string,boolean>={};
    for(const assignment of updates)protectedFields[assignment.split('=')[0]]=true;
    vals.push(JSON.stringify(protectedFields));
    updates.push(`ocr_verified=ocr_verified || $${vals.length}::jsonb`);
    updates.push('updated_at=now()');
    await db.query(`UPDATE pb_aar_player_stats SET ${updates.join(',')} WHERE guild_id=$1 AND battle_id=$2 AND id=$3`, vals);
    await recomputeAutoRatings(guildId);
    return { ok: true };
  });

  const requireAdminOfficer = async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return false;
    if (!access.pbOnly && !access.allianceOnly && await isOfficer(access, userId(req))) return true;
    reply.code(403).send({ error: 'pb_officer_required', message: 'Only Port Battle Officers can manage player guilds.' });
    return false;
  };

  registerPublicRankings(app,{
    pool,guild:guildId,actor:userId,ensure:ensureRankingsSchema,authorized:requireAdminOfficer,
    async externalTags(){
      const cfg=await oneOrNone<any>('SELECT guild_catalog FROM pb_discord_settings WHERE guild_id=$1',[guildId]);
      const guilds=pbGuildCatalogue(cfg?.guild_catalog);
      const protectedTags=new Set(['BOM','BOM2','ALLY',...portBattleSignupGuildTags(guilds).map(normalizePlayerGuildTag),
        ...guilds.filter(g=>g.allied).flatMap(g=>[g.tag,...(Array.isArray(g.aliases)?g.aliases:[])]).map(normalizePlayerGuildTag)]);
      return guildOptions(guilds).filter(tag=>!protectedTags.has(tag));
    },
    refresh:()=>recomputeAutoRatings(guildId),model:LOCAL_OCR_MODEL_VERSION,
    scan:async bytes=>(await import('./pbAarOcr.js')).extractAarScreenshotLocalOcr(bytes),
  });
  registerOcrReview(app,{pool,guild:guildId,actor:userId,refresh:()=>recomputeAutoRatings(guildId),
    access:async(req,reply)=>{if(!await requireAdminOfficer(req,reply))return false;await ensureRankingsSchema();return true;}});
  app.post('/v1/wosb/rankings/merge',async(req:any,reply:any)=>{
    if(!await requireAdminOfficer(req,reply))return;
    await ensureRankingsSchema();
    const {source,target,confirmation}=req.body??{};
    if(confirmation!=='MERGE'||typeof source!=='string'||typeof target!=='string')return reply.code(400).send({message:'Confirm both names.'});
    const ok=await ratingTransaction(pool,guildId,tx=>mergeCaptains(tx,guildId,source,target,userId(req)));
    if(!ok)return reply.code(409).send({message:'Choose two distinct current captains. Refresh the list and try again.'});
    await recomputeAutoRatings(guildId);
    return {ok:true};
  });
  app.get('/v1/wosb/rankings/admin-players', async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();

    const [statsPlayers, overrideRows, ratingsRows, pbCfg] = await Promise.all([
      many<any>(
        `SELECT s.player_key,
                max(s.ign) name,array_agg(s.battle_id) battle_ids,
                (array_agg(CASE WHEN s.external_battle THEN 'ENEMY' ELSE s.side END ORDER BY s.updated_at DESC))[1] AS side,
                array_agg(DISTINCT s.raw_ign) AS igns,
                COUNT(*)::int AS battles,
                (array_agg(s.guild_tag ORDER BY s.updated_at DESC) FILTER (WHERE s.guild_tag IS NOT NULL))[1] AS latest_guild_tag,
                MAX(s.created_at) AS last_seen
         FROM pb_ranked_stats s
         JOIN pb_battles b ON b.id=s.battle_id
         WHERE s.guild_id=$1 AND b.status NOT IN ('CANCELLED','DELETED')
         GROUP BY s.player_key`,
        [guildId],
      ),
      many<any>('SELECT player_key, guild_tag FROM pb_player_guild_overrides WHERE guild_id=$1', [guildId]),
      many<any>('SELECT player_key, rating, source FROM pb_player_ratings WHERE guild_id=$1', [guildId]),
      oneOrNone<any>('SELECT guild_catalog FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
    ]);

    const overrideMap = new Map(overrideRows.map((o) => [String(o.player_key), String(o.guild_tag)]));
    const ratingMap = new Map(ratingsRows.map((r) => [String(r.player_key), r]));
    const players=statsPlayers.map(row=>{
      const playerKey=String(row.player_key),manualGuildTag=overrideMap.get(playerKey)??null;
      const detectedGuildTag=row.latest_guild_tag,rating=ratingMap.get(playerKey);
      return {playerKey,battleIds:row.battle_ids,name:row.name,ignAliases:row.igns,side:row.side,battles:row.battles,manualGuildTag,
        detectedGuildTag,guildTag:manualGuildTag??detectedGuildTag,rating:rating?.rating,ratingSource:rating?.source};
    }).sort((a,b)=>b.battles-a.battles||a.name.localeCompare(b.name));
    const guilds = pbGuildCatalogue(pbCfg?.guild_catalog);
    const allianceGuilds = portBattleSignupGuildTags(guilds).map((t) => normalizePlayerGuildTag(t)).filter(Boolean) as string[];
    const catalogueGuilds=guildOptions(guilds).filter(t=>!allianceGuilds.includes(t));

    return { players, allianceGuilds, catalogueGuilds };
  });

  app.put('/v1/wosb/rankings/player-guild', async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();
    const playerKey=String(req.body?.playerKey??'');
    const cfg=await oneOrNone<any>('SELECT guild_catalog FROM pb_discord_settings WHERE guild_id=$1',[guildId]);
    const raw=req.body?.guildTag;
    const cleaned=normalizePlayerGuildTag(raw);
    if(raw&&(!cleaned||!guildOptions(pbGuildCatalogue(cfg?.guild_catalog)).includes(cleaned)))return reply.code(400).send({message:'Choose a guild from the catalogue.'});
    if(!await oneOrNone<any>('SELECT 1 FROM pb_ranked_stats WHERE guild_id=$1 AND player_key=$2',[guildId,playerKey]))return reply.code(404).send({message:'Unknown captain.'});
    if(!cleaned){
      await db.query('DELETE FROM pb_player_guild_overrides WHERE guild_id=$1 AND player_key=$2',[guildId,playerKey]);
      return {ok:true,playerKey,guildTag:null};
    }
    await db.query(
      `INSERT INTO pb_player_guild_overrides(guild_id, player_key, guild_tag, updated_by, updated_at)
       VALUES($1,$2,$3,$4,now())
       ON CONFLICT(guild_id, player_key) DO UPDATE SET guild_tag=EXCLUDED.guild_tag, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [guildId, playerKey, cleaned, userId(req)],
    );
    return { ok: true, playerKey, guildTag: cleaned };
  });

  type StagedBatchUpload = {
    id: string;
    guildId: string;
    userId: string;
    bytes: Buffer;
    mime: string;
    hash: string;
    extracted: ExtractedScreenshot;
    provider: string;
    model: string;
    createdAt: number;
  };
  const stagedUploads = new Map<string, StagedBatchUpload>();

  function pruneStagedUploads() {
    const cutoff = Date.now() - 30 * 60_000;
    for (const [k, v] of stagedUploads) {
      if (v.createdAt < cutoff) stagedUploads.delete(k);
    }
    const forGuild = [...stagedUploads.values()].filter((v) => v.guildId === guildId);
    if (forGuild.length > 60) {
      forGuild.sort((a, b) => a.createdAt - b.createdAt);
      for (const old of forGuild.slice(0, forGuild.length - 60)) {
        stagedUploads.delete(old.id);
      }
    }
  }

  function slugPortKey(name: string): string {
    const slug = String(name ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return slug || 'imported-battle';
  }

  function resolvePortEntry(rawName: string | null | undefined, catPorts: any[]): { portKey: string; portName: string } {
    const cleaned = cleanIgnDisplay(rawName ?? '') || 'Imported Battle';
    const norm = normalizeIgn(cleaned);
    if (norm && Array.isArray(catPorts)) {
      const exact = catPorts.find((p) => normalizeIgn(p?.name) === norm || normalizeIgn(p?.key) === norm);
      if (exact) {
        return {
          portKey: String(exact.key ?? slugPortKey(exact.name ?? cleaned)),
          portName: String(exact.name ?? cleaned),
        };
      }
    }
    return { portKey: slugPortKey(cleaned), portName: cleaned };
  }

  function gameSelectionToIso(date: string, hour: number, offsetMinutes: number, timeZone = 'America/Chicago'): string | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? '').trim());
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const target = Date.UTC(year, month - 1, day, Number(hour) || 0, Number(offsetMinutes) || 0);
    let value = target;
    for (let i = 0; i < 3; i++) {
      const p = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
          timeZone,
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
          hourCycle: 'h23',
        })
          .formatToParts(new Date(value))
          .map((x) => [x.type, x.value]),
      );
      value += target - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    }
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }

  app.post('/v1/wosb/rankings/admin/import-batch/extract', { bodyLimit: 12 * 1024 * 1024 }, async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();
    pruneStagedUploads();

    const img = decodeImage(req.body?.data);
    if ('error' in img) return reply.code(400).send({ error: 'invalid_image', message: img.error });

    const hash = sha256(img.bytes);
    const dup = await oneOrNone<any>(
      `SELECT e.battle_id, b.port_name
       FROM pb_aar_image_extractions e
       JOIN pb_battles b ON b.id = e.battle_id
       WHERE e.guild_id=$1 AND e.image_hash=$2 AND b.status NOT IN ('DELETED','CANCELLED')
       LIMIT 1`,
      [guildId, hash],
    );

    const { extracted, provider, model } = await extractAarScreenshot(img.mime, img.bytes);
    const uploadId = randomUUID();
    stagedUploads.set(uploadId, {
      id: uploadId,
      guildId,
      userId: userId(req),
      bytes: img.bytes,
      mime: img.mime,
      hash,
      extracted,
      provider,
      model,
      createdAt: Date.now(),
    });

    return {
      uploadId,
      imageHash: hash,
      isScoreboard: Boolean(extracted.isScoreboard),
      extracted,
      duplicateBattle: dup ? { id: String(dup.battle_id), portName: String(dup.port_name ?? 'Battle') } : null,
    };
  });

  app.post('/v1/wosb/rankings/admin/import-batch/commit', async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();
    pruneStagedUploads();

    const rawBattles: any[] = Array.isArray(req.body?.battles) ? req.body.battles : [];
    if (!rawBattles.length) {
      return reply.code(400).send({ error: 'no_battles', message: 'Add at least one battle group to import.' });
    }
    if (rawBattles.length > 20) {
      return reply.code(400).send({ error: 'too_many_battles', message: 'Import at most 20 battles per batch.' });
    }

    const [cfg, cat] = await Promise.all([
      oneOrNone<any>('SELECT guild_catalog, game_time_offset_minutes FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
      catalogue(),
    ]);
    const guilds = pbGuildCatalogue(cfg?.guild_catalog);
    const offsetMinutes = Number(cfg?.game_time_offset_minutes ?? 60);
    const defaultOwner = normalizePlayerGuildTag(guilds.find((g: any) => !g?.allied)?.tag ?? 'BOM') ?? 'BOM';
    const catPorts = Array.isArray(cat?.ports) ? cat.ports : [];

    const imported: Array<{ battleId: string; portName: string; outcome: string; allyCount: number; enemyCount: number; unmatchedAllyCount: number }> = [];
    const failed: Array<{ index: number; error: string }> = [];
    const actor = userId(req);

    for (let idx = 0; idx < rawBattles.length; idx++) {
      const item = rawBattles[idx] ?? {};
      const uploadIds: string[] = Array.isArray(item.uploadIds) ? item.uploadIds.map(String).filter(okId) : [];
      if (!uploadIds.length) {
        failed.push({ index: idx, error: 'No screenshots selected for this battle.' });
        continue;
      }
      if (uploadIds.length > AAR_MAX_IMAGES) {
        failed.push({ index: idx, error: `A battle can have at most ${AAR_MAX_IMAGES} screenshots.` });
        continue;
      }

      const uploads = uploadIds
        .map((id) => stagedUploads.get(id))
        .filter((u): u is StagedBatchUpload => Boolean(u && u.guildId === guildId));
      if (uploads.length !== uploadIds.length) {
        failed.push({ index: idx, error: 'One or more uploaded screenshots expired. Please re-scan the batch.' });
        continue;
      }

      if (!item.allowDuplicate) {
        const dup = await oneOrNone<any>(
          `SELECT e.battle_id, b.port_name
           FROM pb_aar_image_extractions e
           JOIN pb_battles b ON b.id = e.battle_id
           WHERE e.guild_id=$1 AND e.image_hash IN (SELECT jsonb_array_elements_text($2::jsonb)) AND b.status NOT IN ('DELETED','CANCELLED')
           LIMIT 1`,
          [guildId, JSON.stringify(uploads.map((u) => u.hash))],
        );
        if (dup) {
          failed.push({ index: idx, error: `Already imported in ${dup.port_name ?? 'an existing battle'}.` });
          continue;
        }
      }

      const mergedPreview = mergeScoreboardParts(uploads.map((u) => u.extracted));
      if (!mergedPreview || (!mergedPreview.left.length && !mergedPreview.right.length)) {
        failed.push({ index: idx, error: 'No readable scoreboard rows found in these screenshots.' });
        continue;
      }

      const { portKey, portName } = resolvePortEntry(item.portName || mergedPreview.portName, catPorts);
      const rawOutcome = String(item.outcome ?? mergedPreview.outcome ?? 'UNKNOWN').trim().toUpperCase();
      const outcome = ['WIN', 'LOSS', 'DRAW', 'UNKNOWN'].includes(rawOutcome) ? rawOutcome : 'UNKNOWN';
      const friendlyGuild = normalizePlayerGuildTag(item.friendlyGuild) ?? defaultOwner;
      const enemyGuild = normalizePlayerGuildTag(item.enemyGuild) ?? null;
      const rawRate = item.rate !== null && item.rate !== undefined && item.rate !== '' ? Number(item.rate) : null;
      const rate = rawRate && Number.isInteger(rawRate) && rawRate >= 1 && rawRate <= 7 ? rawRate : null;
      const detectedSize = Math.max(mergedPreview.left.length, mergedPreview.right.length, 1);
      const rawTeamSize = item.teamSize !== null && item.teamSize !== undefined && item.teamSize !== '' ? Number(item.teamSize) : detectedSize;
      const teamSize = Math.max(1, Math.min(60, Number.isFinite(rawTeamSize) ? Math.round(rawTeamSize) : detectedSize));
      const rawTimer = item.timerHour !== null && item.timerHour !== undefined && item.timerHour !== '' ? Number(item.timerHour) : null;
      const timerHour = rawTimer !== null && Number.isInteger(rawTimer) && rawTimer >= 0 && rawTimer <= 23 ? rawTimer : null;
      const startsAt = item.battleDate ? gameSelectionToIso(String(item.battleDate), timerHour ?? 20, offsetMinutes) : null;
      const notes = String(item.notes ?? 'Imported from historical scoreboard screenshots.').trim().slice(0, 4000);

      const battleId = randomUUID();
      const tx = await pool.connect();
      let committed = false;
      try {
        await tx.query('BEGIN');
        await tx.query(
          `INSERT INTO pb_battles(
             id, guild_id, port_key, port_name, rate, team_size, attacker, defender,
             starts_at, status, signup_guild, created_by
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'FINISHED',$10,$11)`,
          [battleId, guildId, portKey, portName, rate, teamSize, friendlyGuild, enemyGuild, startsAt, friendlyGuild, actor],
        );
        await tx.query(
          `INSERT INTO pb_battle_reviews(
             battle_id, guild_id, result, notes, recorded_by, report_submitted_at, aar_revision, aar_posted_revision
           ) VALUES($1,$2,$3,$4,$5,now(),0,0)`,
          [battleId, guildId, outcome, notes, actor],
        );
        if (timerHour !== null && !startsAt) {
          await tx.query(
            `INSERT INTO pb_aar_scoreboard_meta(battle_id, guild_id, status, timer_hour, updated_at)
             VALUES($1,$2,'pending',$3,now())`,
            [battleId, guildId, timerHour],
          );
        }
        for (let pos = 0; pos < uploads.length; pos++) {
          const u = uploads[pos];
          const imageId = randomUUID();
          await tx.query(
            `INSERT INTO pb_aar_images(id, guild_id, battle_id, position, mime, bytes, created_by)
             VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [imageId, guildId, battleId, pos, u.mime, u.bytes, actor],
          );
          await tx.query(
            `INSERT INTO pb_aar_image_extractions(
               image_id, guild_id, battle_id, image_hash, status, is_scoreboard, provider, model, raw_json, error, extracted_at
             ) VALUES($1,$2,$3,$4,'ok',$5,$6,$7,$8::jsonb,NULL,now())`,
            [imageId, guildId, battleId, u.hash, Boolean(u.extracted.isScoreboard), u.provider, u.model, JSON.stringify(u.extracted)],
          );
        }
        await tx.query('COMMIT');
        committed = true;
      } catch (err: any) {
        if (!committed) await tx.query('ROLLBACK').catch(() => {});
        failed.push({ index: idx, error: String(err?.message ?? err).slice(0, 200) });
        continue;
      } finally {
        tx.release();
      }

      for (const id of uploadIds) stagedUploads.delete(id);

      const parsed = await parseBattleAarScreenshots(guildId, battleId, {
        force: false,
        catalogue,
        pbGuildCatalogue,
      });
      imported.push({
        battleId,
        portName,
        outcome,
        allyCount: Number(parsed?.allyCount ?? mergedPreview.right.length),
        enemyCount: Number(parsed?.enemyCount ?? mergedPreview.left.length),
        unmatchedAllyCount: Number(parsed?.unmatchedAllyCount ?? 0),
      });
    }

    if (imported.length > 0) {
      await recomputeAutoRatings(guildId);
    }
    return { ok: true, imported, failed };
  });

  app.get('/v1/wosb/rankings/admin/imported-battles', async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();
    const rows = await many<any>(
      `SELECT b.id, b.port_name, b.attacker, b.defender, b.rate, b.team_size, b.starts_at, b.created_at,
              r.result,
              m.ally_count, m.enemy_count, m.unmatched_ally_count, m.battle_size_label, m.timer_hour,
              (SELECT COUNT(*)::int FROM pb_aar_images i WHERE i.battle_id = b.id) AS image_count
       FROM pb_battles b
       LEFT JOIN pb_battle_reviews r ON r.battle_id = b.id
       LEFT JOIN pb_aar_scoreboard_meta m ON m.battle_id = b.id
       WHERE b.guild_id=$1
         AND b.status='FINISHED'
         AND NOT EXISTS (SELECT 1 FROM pb_signups s WHERE s.battle_id = b.id)
         AND EXISTS (SELECT 1 FROM pb_aar_images i WHERE i.battle_id = b.id)
       ORDER BY b.created_at DESC
       LIMIT 50`,
      [guildId],
    );
    return {
      battles: rows.map((row) => ({
        id: String(row.id),
        portName: String(row.port_name),
        friendlyGuild: row.attacker ?? null,
        enemyGuild: row.defender ?? null,
        rate: row.rate != null ? Number(row.rate) : null,
        teamSize: Number(row.team_size ?? 0),
        battleSize: row.battle_size_label ?? (row.team_size ? `${row.team_size}v${row.team_size}` : null),
        timerHour: row.timer_hour != null ? Number(row.timer_hour) : null,
        result: row.result ?? 'UNKNOWN',
        allyCount: Number(row.ally_count ?? 0),
        enemyCount: Number(row.enemy_count ?? 0),
        unmatchedAllyCount: Number(row.unmatched_ally_count ?? 0),
        imageCount: Number(row.image_count ?? 0),
        startsAt: row.starts_at,
        createdAt: row.created_at,
      })),
    };
  });

  app.delete('/v1/wosb/rankings/admin/imported-battles/:id', async (req: any, reply: any) => {
    if (!await requireAdminOfficer(req, reply)) return;
    await ensureRankingsSchema();
    const battleId = String(req.params.id ?? '');
    if (!okId(battleId)) return reply.code(400).send({ error: 'invalid_battle' });

    const [battle, signupCount] = await Promise.all([
      oneOrNone<any>('SELECT id, status FROM pb_battles WHERE guild_id=$1 AND id=$2', [guildId, battleId]),
      oneOrNone<any>('SELECT COUNT(*)::int AS n FROM pb_signups WHERE battle_id=$1', [battleId]),
    ]);
    if (!battle) return reply.code(404).send({ error: 'battle_not_found' });
    if (Number(signupCount?.n ?? 0) > 0) {
      return reply.code(409).send({ error: 'has_signups', message: 'Cannot delete a battle that has Discord signups from here.' });
    }

    await db.query('DELETE FROM pb_battles WHERE guild_id=$1 AND id=$2', [guildId, battleId]);
    await recomputeAutoRatings(guildId);
    void redis.publish('pb:live', JSON.stringify({ battleId: null, kind: 'ratings', at: Date.now() })).catch(() => {});
    return { ok: true };
  });

  setTimeout(() => {
    void recomputeAutoRatings(guildId).catch((err) => console.warn('[pb-rankings] startup rating recalibration failed', err));
  }, 2_000).unref?.();

  /** After a battle leaves or rejoins the rankings. */
  const refreshRatings = () =>
    void recomputeAutoRatings(guildId)
      .then(() => redis.publish('pb:live', JSON.stringify({ battleId: null, kind: 'ratings', at: Date.now() })))
      .catch((err) => console.warn('[pb-rankings] ratings refresh failed', err));
  return { scheduleBattleParse, startRankingsBackfill, refreshRatings, getBackfillStatus: () => backfillState };
}
