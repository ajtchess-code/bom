import { readFile,readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { pool } from "./index.js";

const SENTINEL_TABLES = [
  "sentinel_assets",
  "sentinel_message_assets",
  "sentinel_message_revisions",
  "sentinel_messages",
  "sentinel_events",
  "sentinel_snapshots",
  "sentinel_access_changes",
  "sentinel_access_current",
  "sentinel_emoji_assets",
  "sentinel_restore_jobs",
  "sentinel_restore_webhooks",
  "sentinel_resource_map",
  "sentinel_backfill_state",
  "sentinel_source_health",
  "sentinel_settings",
] as const;

/**
 * Drop all legacy Sentinel tables before recording migrations so disk space is reclaimed
 * immediately on startup even when PostgreSQL is full.
 */
async function purgeSentinelDatabaseObjects(client: { query: (sql: string, values?: any[]) => Promise<any> }) {
  await client.query(`
    DO $$ BEGIN
      IF to_regclass('audit_log') IS NOT NULL THEN
        EXECUTE 'DROP TRIGGER IF EXISTS trg_sentinel_mirror_audit_log ON audit_log';
      END IF;
    END $$;
  `);
  await client.query(`DROP FUNCTION IF EXISTS sentinel_mirror_audit_log() CASCADE`);
  let dropped = 0;
  for (const table of SENTINEL_TABLES) {
    const check = await client.query(`SELECT to_regclass($1) IS NOT NULL AS exists`, [table]);
    if (check.rows?.[0]?.exists) {
      await client.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
      dropped++;
    }
  }
  if (dropped > 0) {
    console.log(`[migrate] Purged ${dropped} legacy Sentinel PostgreSQL tables to reclaim disk space.`);
  }
}

const here=dirname(fileURLToPath(import.meta.url));
const migrationDir=join(here,"../migrations");
const files=(await readdir(migrationDir)).filter(name=>/^\d{3}_.+\.sql$/i.test(name)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
if(!files.length)throw new Error(`No SQL migrations found in ${migrationDir}`);
// Restoring a backup: only the migrations it was made with, so newer ones still run on the restored rows.
const only=process.env.BOM_MIGRATE_ONLY?new Set(process.env.BOM_MIGRATE_ONLY.split(",")):null;

const client=await pool.connect();
try{
  await client.query(`SELECT pg_advisory_lock(hashtext('bom-schema-migrations'))`);
  await purgeSentinelDatabaseObjects(client);
  await client.query(`CREATE TABLE IF NOT EXISTS bom_schema_migrations(
    filename text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  let applied=0,skipped=0;
  for(const filename of files){
    if(only&&!only.has(filename))continue;
    const sql=await readFile(join(migrationDir,filename),"utf8");
    const checksum=createHash("sha256").update(sql).digest("hex");
    const existing=await client.query<{checksum:string}>(`SELECT checksum FROM bom_schema_migrations WHERE filename=$1`,[filename]);
    if(existing.rowCount){
      if(existing.rows[0]?.checksum!==checksum){
        console.warn(`[migration] ${filename} checksum differs from the version previously recorded; leaving the applied database migration unchanged.`);
      }
      skipped++;
      continue;
    }
    console.log(`[migration] applying ${filename}`);
    await client.query("BEGIN");
    try{
      // Historical migrations are intentionally idempotent. On installations that predate
      // the migration ledger, replaying them safely establishes the ledger without a
      // destructive baseline operation.
      await client.query(sql);
      await client.query(`INSERT INTO bom_schema_migrations(filename,checksum) VALUES($1,$2)`,[filename,checksum]);
      await client.query("COMMIT");
      applied++;
    }catch(error){
      await client.query("ROLLBACK").catch(()=>{});
      throw Object.assign(new Error(`Migration ${filename} failed: ${error instanceof Error?error.message:String(error)}`),{cause:error});
    }
  }
  console.log(`PostgreSQL migrations complete (${applied} applied, ${skipped} already recorded, ${files.length} total)`);
}catch(error){
  throw error;
}finally{
  await client.query(`SELECT pg_advisory_unlock(hashtext('bom-schema-migrations'))`).catch(()=>{});
  client.release();
  await pool.end();
}
