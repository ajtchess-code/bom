// The API numbers on the Admin page, and the daily clean-up of old measurements.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { RequestMetrics } from "../../apps/api/dist/requestMetrics.js";
import { loadModules } from "./helpers/loadModules.mjs";

const MIN = 60_000, root = new URL("../../", import.meta.url);
test("requests are counted for 24 hours", () => {
  const t = 1e12, m = new RequestMetrics(t);
  assert.deepEqual(m.summary(t), { count: 0, avgMs: null, p95Ms: null, errorRate: 0, since: new Date(t).toISOString() });
  for (let i = 0; i < 94; i++) m.add(10, false, t);
  for (let i = 0; i < 6; i++) m.add(1000, i === 0, t + 5 * MIN);
  const s = m.summary(t + 6 * MIN);
  assert.equal(s.count, 100); assert.equal(s.avgMs, 69.4); assert.equal(s.errorRate, 0.01); assert.equal(s.p95Ms, 1300, "the step above 1000 ms");
  m.add(5, false, t + 1440 * MIN);
  assert.equal(m.summary(t + 1441 * MIN).count, 7, "the first minute is over, the later one is not");
  assert.equal(m.summary(t + 3000 * MIN).count, 0);
  m.add(1e6, false, t + 3000 * MIN); assert.equal(m.summary(t + 3000 * MIN).p95Ms, 30_000);
});
test("only old rows that nothing reads are removed", async () => {
  const pg = new PGlite();
  for (const f of (await readdir(new URL("packages/db/migrations", root))).filter((f) => f.endsWith(".sql")).sort()) await pg.exec(await readFile(new URL("packages/db/migrations/" + f, root), "utf8"));
  const query = async (sql) => { const r = await pg.query(sql); return { rows: r.rows, rowCount: r.affectedRows ?? 0 }; };
  const { cleanHistory, KEPT_DAYS } = await loadModules(fileURLToPath(new URL("apps/controller/dist/historyCleanup.js", root)), { context: vm.createContext({ console, setTimeout, setInterval }), replace: (s) => (s === "@bom/db" ? { db: { query } } : undefined) });
  await pg.exec(`INSERT INTO worker_health_history(guild_id,worker_id,health_score,created_at) SELECT 'g',1,100,now()-i*interval '1 minute' FROM generate_series(1,40000) i;
    INSERT INTO platform_jobs(id,guild_id,job_type,status,created_at) VALUES(gen_random_uuid(),'g','a','SUCCEEDED',now()-interval '90 days'),(gen_random_uuid(),'g','b','QUEUED',now()-interval '90 days'),(gen_random_uuid(),'g','c','FAILED',now()-interval '9 days')`);
  const removed = { ...(await cleanHistory(0)) };
  assert.deepEqual(removed, { worker_health_history: 40000 - 14 * 1440 + 1, platform_jobs: 1 }); // Several steps of 5000.
  assert.deepEqual((await query(`SELECT job_type FROM platform_jobs ORDER BY 1`)).rows.map((r) => r.job_type), ["b", "c"]);
  assert.deepEqual({ ...(await cleanHistory(0)) }, {});
  for (const keep of ["audit_log", "track_history", "listening_events"]) assert.ok(!KEPT_DAYS.some((k) => k.table === keep));
  await pg.close();
});
