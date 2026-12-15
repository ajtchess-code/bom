#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { db, many, oneOrNone, pool } from '../packages/db/dist/index.js';
import {
  battleOwnerGuildTag,
  cleanIgnDisplay,
  groupExtractedScreenshots,
  mergeGuildCatalogue,
  mergeScoreboardParts,
  normalizeIgn,
  normalizePlayerGuildTag,
  parseKd,
  parseScoreboardNumber,
} from '../packages/shared/dist/index.js';
import { extractAarScreenshotLocalOcr, LOCAL_OCR_MODEL_VERSION, terminateLocalOcrWorker } from '../apps/api/dist/pbAarOcr.js';
import { PB_PORTS } from '../apps/api/dist/pbPortTimers.js';
import { ensureRankingsSchema, parseBattleAarScreenshots, recomputeAutoRatings } from '../apps/api/dist/pbRankings.js';

const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function parseArgs(argv) {
  let folder = '';
  let dryRun = false;
  let concurrency = 2;
  let workers = 4;
  let cachePath = '';
  let reportPath = '';

  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--concurrency=')) concurrency = Math.max(1, Math.min(4, Number(arg.split('=')[1]) || 2));
    else if (arg.startsWith('--workers=')) workers = Math.max(1, Math.min(4, Number(arg.split('=')[1]) || 4));
    else if (arg.startsWith('--cache=')) cachePath = arg.slice(8);
    else if (arg.startsWith('--report=')) reportPath = arg.slice(9);
    else if (!arg.startsWith('-') && !folder) folder = arg;
  }
  return { folder, dryRun, concurrency, workers, cachePath, reportPath };
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function jsonVal(v, fallback) {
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

const slug = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'imported-battle';

const PORT_ALIASES = [
  ['bastionofthenorth', 'North Bastion'],
  ['northbastion', 'North Bastion'],
  ['southbastion', 'South Bastion'],
  ['westbastion', 'West Bastion'],
  ['oneg', 'Oneg'],
  ['devios', 'Devios'],
  ['charleston', 'Charleston'],
  ['lanavidad', 'La Navidad'],
  ['sanmartinas', 'San Martinas'],
  ['sancristobel', 'San Cristobel'],
  ['nisogora', 'Nisogora'],
  ['thermopylae', 'Thermopylae'],
  ['bridgetown', 'Bridgetown'],
  ['aruba', 'Aruba'],
  ['nevis', 'Nevis'],
  ['fiji', 'Fiji'],
  ['severoangelsk', 'Severoangelsk'],
  ['grayisland', 'Gray Island'],
  ['cursedcity', 'Cursed City'],
  ['bordradel', 'Bord Radel'],
  ['lagunablanco', 'Laguna Blanco'],
  ['loscatuano', 'Los Catuano'],
  ['masadora', 'Masadora'],
  ['everston', 'Everston'],
  ['gelbion', 'Gelbion'],
  ['northside', 'Northside'],
];

function resolveCanonicalPort(rawName) {
  const cleaned = cleanIgnDisplay(rawName ?? '') || 'Imported Battle';
  const norm = normalizeIgn(cleaned);
  for (const [needle, canonical] of PORT_ALIASES) {
    if (norm === needle || (needle.length >= 4 && norm.includes(needle))) {
      const entry = PB_PORTS.find((p) => p.name === canonical);
      return {
        portKey: slug(canonical),
        portName: canonical,
        defaultRate: entry?.rate ?? null,
        defaultSize: entry?.size ?? null,
      };
    }
  }
  return { portKey: slug(cleaned), portName: cleaned, defaultRate: null, defaultSize: null };
}

function buildGroupSignature(extractedList) {
  const merged = mergeScoreboardParts(extractedList);
  if (!merged) return { portKey: '', rows: [] };
  const port = resolveCanonicalPort(merged.portName);
  const rows = [...merged.left, ...merged.right].map((r) => ({
    key: normalizeIgn(r.ign),
    damage: Number(r.damage || 0),
    kills: Number(r.kills || 0),
    deaths: Number(r.deaths || 0),
  }));
  return { portKey: port.portKey, rows };
}

function overlapsExistingBattle(sig, existingBattles) {
  const sigMap = new Map(sig.rows.map((r) => [r.key, r]));
  for (const eb of existingBattles) {
    if (sig.portKey && eb.portKey && sig.portKey !== eb.portKey) continue;
    let statMatches = 0;
    let conflicts = 0;
    for (const r of eb.rows) {
      const m = sigMap.get(r.key);
      if (!m) continue;
      if (Math.abs(m.damage - r.damage) <= 1000 && m.kills === r.kills && m.deaths === r.deaths) {
        statMatches++;
      } else {
        conflicts++;
      }
    }
    if (statMatches >= 4 && conflicts <= 1) {
      return { battleId: eb.battleId, portName: eb.portName, statMatches };
    }
  }
  return null;
}

async function compressForStorage(bytes) {
  return sharp(bytes)
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.folder) {
    console.error('Usage: node scripts/import-aar-folder.mjs <folderPath> [--dry-run] [--concurrency=2] [--workers=4] [--cache=path] [--report=path]');
    process.exit(1);
  }
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_HOST) {
    console.error('DATABASE_URL or POSTGRES_HOST/POSTGRES_DATABASE/POSTGRES_USER is required.');
    process.exit(1);
  }
  process.env.BOM_AAR_OCR_WORKERS = String(opts.workers);

  const absFolder = resolve(opts.folder);
  const files = readdirSync(absFolder)
    .filter((f) => IMG_EXTS.has(extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  console.log(`Found ${files.length} image(s) in ${absFolder}`);

  await ensureRankingsSchema();

  const guildRow =
    (await oneOrNone('SELECT guild_id FROM pb_discord_settings ORDER BY updated_at DESC NULLS LAST LIMIT 1')) ??
    (await oneOrNone('SELECT guild_id FROM pb_battles ORDER BY created_at DESC LIMIT 1'));
  if (!guildRow?.guild_id) {
    throw new Error('Could not determine guild_id from pb_discord_settings or pb_battles.');
  }
  const guildId = String(guildRow.guild_id);

  const [existingHashesRows, existingStatsRows, cfg, guildDefaultsRaw, buildCatRaw] = await Promise.all([
    many('SELECT image_hash, battle_id FROM pb_aar_image_extractions e JOIN pb_battles b ON b.id=e.battle_id WHERE e.guild_id=$1 AND b.status NOT IN (\'DELETED\',\'CANCELLED\')', [guildId]),
    many(
      `SELECT s.battle_id, s.ign_key, s.damage, s.kills, s.deaths, b.port_key, b.port_name
       FROM pb_aar_player_stats s
       JOIN pb_battles b ON b.id = s.battle_id
       WHERE s.guild_id=$1 AND b.status NOT IN ('DELETED','CANCELLED')`,
      [guildId],
    ),
    oneOrNone('SELECT guild_catalog FROM pb_discord_settings WHERE guild_id=$1', [guildId]),
    JSON.parse(readFileSync(resolve('data/pb/guild-defaults.json'), 'utf8')),
    JSON.parse(readFileSync(resolve('data/wosb/build_catalogue.json'), 'utf8')),
  ]);

  const existingHashMap = new Map(existingHashesRows.map((r) => [String(r.image_hash), String(r.battle_id)]));
  const pbGuildCatalogue = (raw) => mergeGuildCatalogue(guildDefaultsRaw, jsonVal(raw, []));
  const guilds = pbGuildCatalogue(cfg?.guild_catalog);
  const defaultOwner = normalizePlayerGuildTag(battleOwnerGuildTag({ signup_guild: 'BOM' }, guilds)) ?? 'BOM';

  const existingByBattle = new Map();
  for (const r of existingStatsRows) {
    const bid = String(r.battle_id);
    const cur = existingByBattle.get(bid) ?? {
      battleId: bid,
      portKey: resolveCanonicalPort(r.port_name ?? r.port_key).portKey,
      portName: String(r.port_name ?? ''),
      rows: [],
    };
    cur.rows.push({
      key: String(r.ign_key),
      damage: Number(r.damage || 0),
      kills: Number(r.kills || 0),
      deaths: Number(r.deaths || 0),
    });
    existingByBattle.set(bid, cur);
  }
  const existingBattles = [...existingByBattle.values()];

  const cache = new Map();
  if (opts.cachePath && existsSync(opts.cachePath)) {
    try {
      const saved = JSON.parse(readFileSync(opts.cachePath, 'utf8'));
      for (const [k, v] of Object.entries(saved)) cache.set(k, v);
      console.log(`Loaded ${cache.size} cached OCR extraction(s) from ${opts.cachePath}`);
    } catch {}
  }

  const seenHashes = new Set();
  const folderDuplicateFiles = [];
  const dbDuplicateFiles = [];
  const toProcess = [];

  for (const fileName of files) {
    const fullPath = join(absFolder, fileName);
    const rawBytes = readFileSync(fullPath);
    const hash = sha256(rawBytes);
    if (seenHashes.has(hash)) {
      folderDuplicateFiles.push({ fileName, hash });
      continue;
    }
    seenHashes.add(hash);
    if (existingHashMap.has(hash)) {
      dbDuplicateFiles.push({ fileName, hash, battleId: existingHashMap.get(hash) });
      continue;
    }
    toProcess.push({ id: fileName, fileName, fullPath, rawBytes, hash });
  }

  console.log(
    `Unique new files to scan: ${toProcess.length} | Folder dupes: ${folderDuplicateFiles.length} | Already in DB: ${dbDuplicateFiles.length}`,
  );

  const t0 = Date.now();
  let scanIdx = 0;
  let scanned = 0;
  const extractedItems = new Array(toProcess.length);

  async function scanWorker() {
    while (scanIdx < toProcess.length) {
      const i = scanIdx++;
      const item = toProcess[i];
      const cached = cache.get(item.hash);
      if (cached && cached.model === LOCAL_OCR_MODEL_VERSION && cached.extracted) {
        extractedItems[i] = { ...item, extracted: cached.extracted };
      } else {
        const extracted = await extractAarScreenshotLocalOcr(item.rawBytes);
        cache.set(item.hash, { fileName: item.fileName, model: LOCAL_OCR_MODEL_VERSION, extracted });
        extractedItems[i] = { ...item, extracted };
      }
      scanned++;
      if (scanned % 20 === 0 || scanned === toProcess.length) {
        if (opts.cachePath) {
          mkdirSync(dirname(resolve(opts.cachePath)), { recursive: true });
          writeFileSync(resolve(opts.cachePath), JSON.stringify(Object.fromEntries(cache), null, 2));
        }
        console.log(`Scanned ${scanned}/${toProcess.length} (${Math.round((Date.now() - t0) / 1000)}s)`);
      }
    }
  }

  await Promise.all(Array.from({ length: opts.concurrency }, () => scanWorker()));
  await terminateLocalOcrWorker();

  if (opts.cachePath) {
    mkdirSync(dirname(resolve(opts.cachePath)), { recursive: true });
    writeFileSync(resolve(opts.cachePath), JSON.stringify(Object.fromEntries(cache), null, 2));
  }

  const { groups, skipped } = groupExtractedScreenshots(extractedItems, 10);
  const newGroups = [];
  const overlapSkipped = [];

  for (const g of groups) {
    const sig = buildGroupSignature(g.items.map((x) => x.extracted));
    const dup = overlapsExistingBattle(sig, existingBattles);
    if (dup) {
      overlapSkipped.push({
        files: g.items.map((x) => x.fileName),
        detectedPort: g.portName,
        matchedBattleId: dup.battleId,
        matchedPortName: dup.portName,
        statMatches: dup.statMatches,
      });
    } else {
      newGroups.push(g);
    }
  }

  console.log('\n=== BATCH GROUPING & DEDUP SUMMARY ===');
  console.log(`Total files scanned: ${files.length}`);
  console.log(`Exact folder dupes skipped: ${folderDuplicateFiles.length}`);
  console.log(`Exact DB hash dupes skipped: ${dbDuplicateFiles.length}`);
  console.log(`Non-scoreboard skipped: ${skipped.length}`);
  console.log(`Existing-DB battle overlaps skipped: ${overlapSkipped.length}`);
  console.log(`New battles to import: ${newGroups.length} (${newGroups.reduce((a, g) => a + g.items.length, 0)} screenshots)`);

  const importedBattles = [];
  const failedBattles = [];

  if (!opts.dryRun && newGroups.length > 0) {
    for (let gi = 0; gi < newGroups.length; gi++) {
      const g = newGroups[gi];
      const mergedPreview = mergeScoreboardParts(g.items.map((x) => x.extracted));
      const { portKey, portName, defaultRate } = resolveCanonicalPort(g.portName || mergedPreview?.portName);
      const outcome = g.outcome ?? 'UNKNOWN';
      const detectedSize = Math.max(g.leftCount, g.rightCount, 1);
      const battleId = randomUUID();
      const notes = `Imported from archive screenshots (${g.items.map((x) => x.fileName).join(', ')}).`.slice(0, 4000);

      const compressedImages = await Promise.all(
        g.items.map(async (item) => ({
          ...item,
          mime: 'image/webp',
          bytes: await compressForStorage(item.rawBytes),
        })),
      );

      const tx = await pool.connect();
      let committed = false;
      try {
        await tx.query('BEGIN');
        await tx.query(
          `INSERT INTO pb_battles(
             id, guild_id, port_key, port_name, rate, team_size, attacker, defender,
             starts_at, status, signup_guild, created_by
           ) VALUES($1,$2,$3,$4,$5,$6,$7,NULL,NULL,'FINISHED',$7,'bulk-import')`,
          [battleId, guildId, portKey, portName, defaultRate, detectedSize, defaultOwner],
        );
        await tx.query(
          `INSERT INTO pb_battle_reviews(
             battle_id, guild_id, result, notes, recorded_by, report_submitted_at, aar_revision, aar_posted_revision
           ) VALUES($1,$2,$3,$4,'bulk-import',now(),0,0)`,
          [battleId, guildId, outcome, notes],
        );
        for (let pos = 0; pos < compressedImages.length; pos++) {
          const img = compressedImages[pos];
          const imageId = randomUUID();
          await tx.query(
            `INSERT INTO pb_aar_images(id, guild_id, battle_id, position, mime, bytes, created_by)
             VALUES($1,$2,$3,$4,$5,$6,'bulk-import')`,
            [imageId, guildId, battleId, pos, img.mime, img.bytes],
          );
          await tx.query(
            `INSERT INTO pb_aar_image_extractions(
               image_id, guild_id, battle_id, image_hash, status, is_scoreboard, provider, model, raw_json, error, extracted_at
             ) VALUES($1,$2,$3,$4,'ok',true,'local-ocr',$5,$6::jsonb,NULL,now())`,
            [imageId, guildId, battleId, img.hash, LOCAL_OCR_MODEL_VERSION, JSON.stringify(img.extracted)],
          );
        }
        await tx.query('COMMIT');
        committed = true;
      } catch (err) {
        if (!committed) await tx.query('ROLLBACK').catch(() => {});
        failedBattles.push({ groupIndex: gi, portName, files: g.items.map((x) => x.fileName), error: String(err?.message ?? err) });
        continue;
      } finally {
        tx.release();
      }

      const parsed = await parseBattleAarScreenshots(guildId, battleId, {
        force: false,
        catalogue: async () => buildCatRaw,
        pbGuildCatalogue,
      });
      importedBattles.push({
        battleId,
        portName,
        outcome,
        rate: defaultRate,
        teamSize: detectedSize,
        screenshots: g.items.map((x) => x.fileName),
        allyCount: Number(parsed?.allyCount ?? g.rightCount),
        enemyCount: Number(parsed?.enemyCount ?? g.leftCount),
        unmatchedAllyCount: Number(parsed?.unmatchedAllyCount ?? 0),
      });
      console.log(`  [${gi + 1}/${newGroups.length}] Imported ${portName} (${outcome}) — ${parsed?.allyCount ?? 0}A / ${parsed?.enemyCount ?? 0}E (${g.items.length} shot(s))`);
    }

    if (importedBattles.length > 0) {
      const ratingsRes = await recomputeAutoRatings(guildId);
      console.log(`Ratings recalculated:`, ratingsRes);
    }
  }

  const dbStats = await oneOrNone(
    `SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
            (SELECT COUNT(*)::int FROM pb_battles WHERE guild_id=$1 AND status NOT IN ('DELETED','CANCELLED')) AS total_battles,
            (SELECT COUNT(*)::int FROM pb_aar_scoreboard_meta WHERE guild_id=$1 AND status='parsed') AS parsed_battles,
            (SELECT COUNT(*)::int FROM pb_aar_player_stats WHERE guild_id=$1) AS total_appearances,
            (SELECT COUNT(DISTINCT player_key)::int FROM pb_aar_player_stats WHERE guild_id=$1 AND side='ALLY') AS tracked_allies`,
    [guildId],
  );

  const report = {
    dryRun: opts.dryRun,
    guildId,
    folder: absFolder,
    totalFiles: files.length,
    folderDuplicateFiles,
    dbDuplicateFiles,
    skippedNonScoreboard: skipped.map((s) => s.fileName),
    overlapSkipped,
    newGroupsPreview: newGroups.map((g) => ({
      portName: resolveCanonicalPort(g.portName).portName,
      rawPortName: g.portName,
      outcome: g.outcome,
      reporterName: g.reporterName,
      reporterShip: g.reporterShip,
      leftCount: g.leftCount,
      rightCount: g.rightCount,
      files: g.items.map((x) => x.fileName),
    })),
    importedBattles,
    failedBattles,
    dbStats,
  };

  if (opts.reportPath) {
    mkdirSync(dirname(resolve(opts.reportPath)), { recursive: true });
    writeFileSync(resolve(opts.reportPath), JSON.stringify(report, null, 2));
    console.log(`Report saved to ${opts.reportPath}`);
  }
  console.log('DB Summary:', dbStats);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await terminateLocalOcrWorker().catch(() => {});
  await pool.end().catch(() => {});
  process.exit(1);
});
