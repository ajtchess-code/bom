// Migration 201 removes the tables of old features, but never one that still holds rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const folder = new URL("../../packages/db/migrations/", import.meta.url), LAST = "201_drop_empty_unused_tables.sql";
test("empty unused tables go, tables with rows and what they link to stay", async () => {
  const pg = new PGlite(), has = async (t) => (await pg.query("SELECT to_regclass($1) IS NOT NULL AS yes", [t])).rows[0].yes;
  for (const f of (await readdir(folder)).filter((f) => f.endsWith(".sql") && f < LAST).sort()) await pg.exec(await readFile(new URL(f, folder), "utf8"));
  assert.ok(await has("ship_builds") && await has("clash_tool_documents"));
  const columns = (await pg.query(`SELECT column_name AS name, data_type AS type FROM information_schema.columns WHERE table_name='ship_builds' AND is_nullable='NO' AND column_default IS NULL AND is_identity='NO'`)).rows;
  const value = (t) => (/int|numeric|double|real/.test(t) ? "1" : t === "uuid" ? "gen_random_uuid()" : /json/.test(t) ? "'{}'" : /time|date/.test(t) ? "now()" : t === "boolean" ? "true" : t === "ARRAY" ? "'{}'" : "'x'");
  await pg.exec(`INSERT INTO ship_builds(${columns.map((c) => c.name)}) VALUES(${columns.map((c) => value(c.type))})`);
  const sql = await readFile(new URL(LAST, folder), "utf8");
  await pg.exec(sql); await pg.exec(sql); // It may run twice.
  assert.ok(await has("ship_builds"), "it has a row");
  for (const t of ["ship_build_revisions", "clash_tool_documents", "game_hub_jobs", "channel_layout_backups", "pb_player_ign_links"]) assert.equal(await has(t), false, t);
  for (const t of ["pb_battles", "audit_log", "pb_tactical_briefs", "pb_guild_catalogue_backups"]) assert.ok(await has(t), t);
  await pg.close();
});
