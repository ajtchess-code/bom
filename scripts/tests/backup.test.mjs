// The nightly backup: everything comes back the same, and a damaged or foreign file is refused.
import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { backupDue, backupKey, listBackups, offsite, readBackup, runBackup, trimOffsite, upload } from "../backup.mjs";
import { restore } from "../restore-backup.mjs";

const env = { ...process.env, BACKUP_KEY: "a long test key" }, HOUR = 3_600_000;
test("a damaged backup is called damaged, whatever the unpacker says about it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bom-damaged-")), file = join(dir, "x.bombackup");
  try {
    const plain = Buffer.from(randomBytes(200_000).toString("base64")), size = Buffer.alloc(4); size.writeUInt32BE(plain.length);
    const packed = gzipSync(Buffer.concat([size, plain, Buffer.alloc(4)])), salt = randomBytes(16), iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", scryptSync("k", salt, 32), iv), body = Buffer.concat([cipher.update(packed), cipher.final()]);
    // It is larger than one read, so that the unpacker speaks before the check at the end.
    const whole = Buffer.concat([Buffer.from("BOMBK1"), salt, iv, body, cipher.getAuthTag()]);
    const read = async (bytes) => { await writeFile(file, bytes); const out = []; for await (const piece of readBackup(file, "k")) if (piece) out.push(piece); return Buffer.concat(out).toString(); };
    assert.ok(await read(whole) === plain.toString());
    // The first packed byte turned into one that means "too many length or distance symbols".
    const symbols = Buffer.from(whole); symbols[34 + 10] ^= packed[10] ^ 0xfd;
    await assert.rejects(read(symbols), /damaged/);
    for (const at of [6, 22, 34, 44, 60, 100_000, whole.length - 20, whole.length - 1]) { const bad = Buffer.from(whole); bad[at] ^= 4; await assert.rejects(read(bad), /damaged/, `byte ${at}`); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test("a backup runs once a day at its hour, or later when that hour was missed", () => {
  const nine = Date.UTC(2026, 11, 26, 9, 5);
  assert.equal(backupDue({ now: nine }), true, "the first one runs at once");
  assert.equal(backupDue({ now: nine, lastOk: nine - 24 * HOUR }), true);
  assert.equal(backupDue({ now: nine, lastOk: nine - 0.1 * HOUR }), false);
  assert.equal(backupDue({ now: nine + 3 * HOUR, lastOk: nine - 21 * HOUR }), false, "another hour");
  assert.equal(backupDue({ now: nine + 3 * HOUR, lastOk: nine - 30 * HOUR }), true, "the host was off at nine");
  assert.equal(backupDue({ now: nine, lastOk: nine - 48 * HOUR, lastTry: nine - HOUR }), false, "a failed try is not repeated at once");
});
test("a backup needs a key, and its own one comes first", () => {
  assert.throws(() => backupKey({}), /BACKUP_KEY/);
  assert.equal(backupKey({ INTERNAL_API_TOKEN: "x" }).name, "INTERNAL_API_TOKEN");
  assert.equal(backupKey({ INTERNAL_API_TOKEN: "x", BACKUP_KEY: "y" }).secret, "y");
});
test("the second copy goes to the storage, and only the newest ones stay there", async () => {
  const store = new Map([["bom-backups/bom-2026-01-01T0900Z.bombackup", ""], ["bom-backups/bom-2026-01-02T0900Z.bombackup", ""], ["bom-backups/notes.txt", ""]]);
  const server = createServer(async (q, a) => {
    const chunks = []; for await (const c of q) chunks.push(c);
    const url = new URL(q.url, "http://x"), name = decodeURIComponent(url.pathname.replace("/bucket", "").slice(1));
    assert.match(q.headers.authorization, /^AWS4-HMAC-SHA256 Credential=id\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    if (q.method === "PUT") store.set(name, Buffer.concat(chunks).toString());
    if (q.method === "DELETE") { store.delete(name); a.statusCode = 204; return a.end(); }
    a.end(q.method === "GET" ? [...store.keys()].map((k) => `<Key>${k}</Key>`).join("") : "");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = await mkdtemp(join(tmpdir(), "bk-"));
  try {
    const c = offsite({ BACKUP_S3_ENDPOINT: `http://127.0.0.1:${server.address().port}/`, BACKUP_S3_BUCKET: "bucket", BACKUP_S3_KEY_ID: "id", BACKUP_S3_SECRET: "s" });
    assert.equal(offsite({ BACKUP_S3_ENDPOINT: "https://x" }), null);
    await writeFile(join(dir, "bom-2026-01-03T0900Z.bombackup"), "content");
    await upload(c, join(dir, "bom-2026-01-03T0900Z.bombackup")); await trimOffsite(c, 2);
    assert.deepEqual([...store.keys()].sort(), ["bom-backups/bom-2026-01-02T0900Z.bombackup", "bom-backups/bom-2026-01-03T0900Z.bombackup", "bom-backups/notes.txt"]);
    assert.equal(store.get("bom-backups/bom-2026-01-03T0900Z.bombackup"), "content");
  } finally { server.close(); await rm(dir, { recursive: true, force: true }); }
});

const base = process.env.POSTGRES_TEST_URL;
test("everything comes back the same in an empty database", { skip: !base && "needs POSTGRES_TEST_URL" }, async () => {
  const { default: pg } = await import("pg"), at = (name) => { const u = new URL(base); u.pathname = "/" + name; return u.href; };
  const names = ["bk_from", "bk_to", "bk_full"].map((n) => `${n}_${process.pid}`), admin = new pg.Client({ connectionString: base }), dir = await mkdtemp(join(tmpdir(), "bk-"));
  await admin.connect();
  const pools = [];
  try {
    for (const n of names) await admin.query(`CREATE DATABASE ${n}`);
    const [from, to, full] = names.map(at), db = new pg.Pool({ connectionString: from }); pools.push(db);
    const made = spawnSync(process.execPath, [fileURLToPath(new URL("../../packages/db/dist/migrate.js", import.meta.url))], { env: { ...process.env, DATABASE_URL: from }, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    // A table and a column that no migration makes, and values that are easy to get wrong.
    await db.query(`CREATE TABLE made_while_running(id bigserial PRIMARY KEY, name text UNIQUE, tags text[], raw bytea, n numeric(30,10), at timestamptz, big bigint, body json, twice int GENERATED ALWAYS AS (length(name)*2) STORED, battle int)`);
    await db.query(`CREATE INDEX made_idx ON made_while_running(at) WHERE at IS NOT NULL`);
    await db.query(`ALTER TABLE audit_log ADD COLUMN added_later text DEFAULT 'x'`);
    await db.query(`INSERT INTO made_while_running(name,tags,raw,n,at,big,body) VALUES($1,$2,$3,'12345678901234567890.0123456789','2026-12-25 20:22:01.123456-06',9007199254740993,$4),(NULL,NULL,NULL,NULL,NULL,NULL,'null')`, ["a\tb\\c\nd\r — 한국어 🎵 \\N", ["x,y", '"q"', null], Buffer.from([0, 1, 255, 10]), '{ "a":\n 1}']);
    await db.query(`INSERT INTO made_while_running(name) SELECT 'row '||i||repeat('x',200) FROM generate_series(1,20000) i`);
    await db.query(`INSERT INTO worker_health_history(guild_id,worker_id,health_score) VALUES('g',1,100)`);
    const r = await runBackup({ pool: db, dir, env });
    assert.ok(r.rows > 20000); assert.equal(listBackups(dir).length, 1);
    assert.deepEqual((await db.query(`SELECT ok,offsite,error,tables FROM backup_runs`)).rows, [{ ok: true, offsite: false, error: null, tables: r.tables }]);

    await restore({ file: r.file, url: to, env, log() {} });
    const back = new pg.Pool({ connectionString: to }); pools.push(back);
    const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1`)).rows.map((x) => x.tablename);
    assert.deepEqual((await back.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1`)).rows.map((x) => x.tablename), tables);
    for (const t of tables) {
      if (t === "backup_runs") continue; // Written after the backup was made.
      const sum = (p) => p.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text,E'\\n' ORDER BY x::text),'')) AS sum FROM "${t}" x`).then((q) => q.rows[0]);
      if (t === "worker_health_history") { assert.equal((await sum(back)).n, 0); continue; }
      assert.deepEqual(await sum(back), await sum(db), t);
    }
    const shape = `SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1,2`;
    assert.deepEqual((await back.query(shape)).rows, (await db.query(shape)).rows, "all links and rules are back");
    const indexes = `SELECT indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1`;
    assert.deepEqual((await back.query(indexes)).rows, (await db.query(indexes)).rows);
    assert.equal((await back.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgenabled='D'`)).rows[0].n, 0);
    assert.equal((await back.query(`INSERT INTO made_while_running(name) VALUES('next') RETURNING id::int`)).rows[0].id, 20003, "ids go on where they were");

    // What must not work.
    await assert.rejects(restore({ file: r.file, url: to, env, log() {} }), /already has/);
    await assert.rejects(restore({ file: r.file, url: full, env: { ...env, BACKUP_KEY: "wrong" }, log() {} }), /key is wrong/);
    const bytes = await readFile(r.file), bad = join(dir, "bad");
    for (let i = 0; i < 40; i++) { // One changed bit, anywhere after the heading.
      const copy = Buffer.from(bytes); copy[40 + Math.floor(((bytes.length - 41) * i) / 39)] ^= 1 << i % 8; await writeFile(bad, copy);
      await assert.rejects(restore({ file: bad, url: full, env, log() {} }), /damaged/, `at step ${i}`);
    }
    await writeFile(bad, bytes.subarray(0, bytes.length - 5000)); await assert.rejects(restore({ file: bad, url: full, env, log() {} }), /damaged/);
    const left = new pg.Pool({ connectionString: full }); pools.push(left);
    assert.equal((await left.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'`)).rows[0].n, 0, "a wrong key or a damaged file does not touch the database");
    // A failure is recorded, and earlier copies stay.
    await assert.rejects(runBackup({ pool: db, dir, env: { ...env, BACKUP_S3_ENDPOINT: "http://127.0.0.1:1", BACKUP_S3_BUCKET: "b", BACKUP_S3_KEY_ID: "i", BACKUP_S3_SECRET: "s" } }));
    const last = (await db.query(`SELECT ok,file,error FROM backup_runs ORDER BY id DESC LIMIT 1`)).rows[0];
    assert.equal(last.ok, false); assert.ok(last.file && last.error);
  } finally {
    await Promise.all(pools.map((p) => p.end()));
    // Not WITH (FORCE): that would cut off connections that are still closing, which then report an error.
    for (const n of names) for (let i = 0; ; i++) try { await admin.query(`DROP DATABASE IF EXISTS ${n}`); break; } catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); }
    await admin.end(); await rm(dir, { recursive: true, force: true });
  }
});
