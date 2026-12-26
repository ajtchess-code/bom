// Nightly copy of the database: every table with PostgreSQL's own COPY, compressed, encrypted, and read back to check it.
// It needs no pg_dump on the host. scripts/restore-backup.mjs puts a copy back. See docs/OPERATIONS.md.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { basename, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip, createGzip } from "node:zlib";

const MAGIC = "BOMBK1", EXT = ".bombackup";
/** Measurements and live state: the tables come back empty, which is fine. */
export const WITHOUT_ROWS = new Set(["worker_health_history", "music_metrics", "dashboard_performance_samples", "live_kv", "live_lists", "live_sets", "live_sorted_sets"]);
const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;

export function backupKey(env = process.env) {
  const name = ["BACKUP_KEY", "CREDENTIAL_ENCRYPTION_KEY", "INTERNAL_API_TOKEN"].find((k) => env[k]?.trim());
  if (!name) throw new Error("Set BACKUP_KEY: without it the backup cannot be encrypted");
  return { name, secret: env[name].trim() };
}
const derive = (secret, salt) => scryptSync(secret, salt, 32);

/**
 * Tables with the columns that can be copied (generated ones are calculated again), and the counters behind ids.
 * Some tables and columns are made by the bot while it runs and not by a migration, so their definitions go along.
 */
async function describe(client) {
  const tables = (await client.query(`SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE a.attgenerated='') AS columns,
      json_agg(json_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) AS definition,
      (SELECT json_agg(json_build_object('name',k.conname,'type',k.contype,'def',pg_get_constraintdef(k.oid))) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype IN ('p','u','c','f')) AS constraints,
      (SELECT json_agg(pg_get_indexdef(i.indexrelid)) FROM pg_index i WHERE i.indrelid=c.oid AND NOT EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conindid=i.indexrelid)) AS indexes
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname='public' AND c.relkind='r' GROUP BY c.oid,c.relname ORDER BY c.relname`)).rows;
  const sequences = (await client.query(`SELECT sequencename AS name, last_value::text AS value FROM pg_sequences WHERE schemaname='public' AND last_value IS NOT NULL`)).rows;
  const migrations = tables.some((t) => t.name === "bom_schema_migrations") ? (await client.query(`SELECT filename FROM bom_schema_migrations ORDER BY filename`)).rows.map((r) => r.filename) : [];
  return { tables, sequences, migrations };
}
const frame = (data) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return [size, data]; };
const END = Buffer.alloc(4);

/** The plain content: a JSON heading, then for each table a JSON line, its COPY data in frames, and an empty frame. */
async function* content(client, copyTo, meta, count) {
  yield* frame(Buffer.from(JSON.stringify({ version: 1, createdAt: new Date().toISOString(), migrations: meta.migrations, sequences: meta.sequences, tables: meta.tables.length })));
  for (const t of meta.tables) {
    yield* frame(Buffer.from(JSON.stringify(t)));
    if (!WITHOUT_ROWS.has(t.name)) {
      const stream = client.query(copyTo(`COPY public.${ident(t.name)} (${t.columns.map(ident).join(",")}) TO STDOUT`));
      for await (const chunk of stream) if (chunk.length) yield* frame(chunk);
      count.rows += stream.rowCount ?? 0;
    }
    yield END;
  }
}

/** Decrypts and unpacks a backup, frame by frame. It throws at the end if a single bit was changed. */
export async function* readBackup(file, secret) {
  const size = statSync(file).size, fd = openSync(file, "r"), head = Buffer.alloc(34), tag = Buffer.alloc(16);
  try { readSync(fd, head, 0, 34, 0); readSync(fd, tag, 0, 16, size - 16); } finally { closeSync(fd); }
  if (head.subarray(0, 6).toString() !== MAGIC) throw new Error("This is not a BOM backup file");
  const decipher = createDecipheriv("aes-256-gcm", derive(secret, head.subarray(6, 22)), head.subarray(22, 34));
  decipher.setAuthTag(tag);
  // Damaged data fails in the unpacker (its codes, as it has many texts) or in the check at the end.
  const wrongKey = (e) => (["Z_DATA_ERROR", "Z_BUF_ERROR", "Z_NEED_DICT"].includes(e?.code) || /authenticate/i.test(e?.message ?? "") ? new Error("The backup cannot be opened: the key is wrong or the file is damaged") : e);
  const gunzip = createGunzip(), done = pipeline(createReadStream(file, { start: 34, end: size - 17 }), decipher, gunzip);
  done.catch(() => {});
  let parts = [], have = 0, need = 4, inSize = true;
  try {
    for await (const chunk of gunzip) {
      parts.push(chunk); have += chunk.length;
      while (have >= need) {
        const all = parts.length === 1 ? parts[0] : Buffer.concat(parts), piece = all.subarray(0, need);
        parts = [all.subarray(need)]; have -= need;
        if (inSize) { need = piece.readUInt32BE(); inSize = need === 0; if (inSize) { need = 4; yield null; } }
        else { yield piece; need = 4; inSize = true; }
      }
    }
    await done;
  } catch (e) { throw wrongKey(e); }
  if (have || !inSize) throw new Error("The backup ends too early");
}
/** Reads the whole backup once. Only at its end is it certain that nothing was changed. */
export async function verify(file, secret) {
  let tables = 0, bytes = 0;
  for await (const piece of readBackup(file, secret)) { if (piece === null) tables++; else bytes += piece.length; }
  return { tables, bytes };
}

export async function writeBackup({ pool, dir, env = process.env, now = new Date() }) {
  const { to: copyTo } = await import("pg-copy-streams"), key = backupKey(env);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith(".tmp")) rmSync(join(dir, f), { force: true });
  const client = await pool.connect();
  const file = join(dir, `bom-${now.toISOString().slice(0, 16).replace(":", "")}Z${EXT}`), temp = file + ".tmp", count = { rows: 0 };
  try {
    const size = Number((await client.query(`SELECT pg_database_size(current_database()) AS n`)).rows[0].n), disk = statfsSync(dir), free = disk.bavail * disk.bsize;
    if (free < size / 2 + 200e6) throw new Error(`Not enough disk space: ${Math.round(free / 1e6)} MB is free and the database is ${Math.round(size / 1e6)} MB`);
    // One moment in time for all tables, without holding anyone up.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const meta = await describe(client);
    if (!meta.tables.length) throw new Error("The database has no tables");
    const salt = randomBytes(16), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", derive(key.secret, salt), iv);
    const out = createWriteStream(temp, { mode: 0o600 });
    out.write(Buffer.concat([Buffer.from(MAGIC), salt, iv]));
    await pipeline(Readable.from(content(client, copyTo, meta, count), { objectMode: false }), createGzip({ level: 6 }), cipher, out, { end: false });
    await new Promise((ok, no) => { out.once("error", no); out.end(cipher.getAuthTag(), ok); });
    await client.query("COMMIT");
    const checked = await verify(temp, key.secret);
    if (checked.tables !== meta.tables.length) throw new Error("The finished backup could not be read back");
    renameSync(temp, file);
    return { file, bytes: statSync(file).size, tables: meta.tables.length, rows: count.rows, keyName: key.name };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); rmSync(temp, { force: true }); throw e; }
  finally { client.release(); }
}

/** Newest first. */
export const listBackups = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith("bom-") && f.endsWith(EXT)).sort().reverse() : []);

// ---- A second copy elsewhere: any S3-compatible storage, such as Cloudflare R2 ----
export function offsite(env = process.env) {
  const c = { endpoint: env.BACKUP_S3_ENDPOINT?.trim().replace(/\/$/, ""), bucket: env.BACKUP_S3_BUCKET?.trim(), id: env.BACKUP_S3_KEY_ID?.trim(), secret: env.BACKUP_S3_SECRET?.trim(), region: env.BACKUP_S3_REGION?.trim() || "auto" };
  return c.endpoint && c.bucket && c.id && c.secret ? c : null;
}
const hex = (data) => createHash("sha256").update(data).digest("hex"), hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const encode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
async function s3(c, method, name, { query = {}, body = null, length = 0, hash = hex("") } = {}) {
  const url = new URL(`${c.endpoint}/${encode(c.bucket)}${name ? "/" + name.split("/").map(encode).join("/") : ""}`);
  const search = Object.entries(query).map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join("&"), at = new Date().toISOString().replace(/[-:]|\.\d+/g, ""), day = at.slice(0, 8);
  const headers = { host: url.host, "x-amz-content-sha256": hash, "x-amz-date": at }, signed = Object.keys(headers).sort().join(";"), scope = `${day}/${c.region}/s3/aws4_request`;
  const canonical = [method, url.pathname, search, ...Object.keys(headers).sort().map((k) => `${k}:${headers[k]}`), "", signed, hash].join("\n");
  const key = ["s3", "aws4_request"].reduce((k, part) => hmac(k, part), hmac(hmac("AWS4" + c.secret, day), c.region));
  const signature = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", at, scope, hex(canonical)].join("\n")).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${c.id}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
  if (body) headers["content-length"] = length;
  return new Promise((ok, no) => {
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url.origin + url.pathname + (search ? "?" + search : ""), { method, headers, timeout: 120_000 }, (res) => {
      let text = ""; res.setEncoding("utf8"); res.on("data", (d) => { if (text.length < 2e6) text += d; });
      res.on("end", () => (res.statusCode < 300 ? ok(text) : no(new Error(`The second storage answered ${res.statusCode}${/<Code>(\w+)/.exec(text)?.[1] ? " " + /<Code>(\w+)/.exec(text)[1] : ""}`))));
      res.on("error", no);
    });
    req.on("timeout", () => req.destroy(new Error("The second storage did not answer"))); req.on("error", no);
    if (body) pipeline(body, req).catch(no); else req.end();
  });
}
export async function upload(c, file) {
  const sum = createHash("sha256");
  for await (const chunk of createReadStream(file)) sum.update(chunk);
  await s3(c, "PUT", "bom-backups/" + basename(file), { body: createReadStream(file), length: statSync(file).size, hash: sum.digest("hex") });
}
export async function trimOffsite(c, keep) {
  const text = await s3(c, "GET", "", { query: { "list-type": "2", prefix: "bom-backups/bom-" } });
  const names = [...text.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).filter((n) => n.endsWith(EXT)).sort().reverse();
  for (const name of names.slice(keep)) await s3(c, "DELETE", name);
  return names.length;
}

/** Whether the nightly backup should run now. Once a day at `hour` (UTC), or later when that moment was missed. */
export function backupDue({ lastOk, lastTry, now = Date.now(), hour = 9 }) {
  const HOUR = 3_600_000;
  if (lastTry && now - lastTry < 6 * HOUR) return false;
  if (!lastOk) return true;
  const age = now - lastOk;
  return age > 30 * HOUR || (age > 18 * HOUR && new Date(now).getUTCHours() === hour);
}

/** Makes the backup, sends the second copy, removes old ones and records the result. */
export async function runBackup({ pool, dir, env = process.env }) {
  const keep = Math.max(1, Number(env.BACKUP_KEEP) || 7), keepOffsite = Math.max(1, Number(env.BACKUP_S3_KEEP) || 30), store = offsite(env);
  let made = null, error = null, sent = false;
  try {
    made = await writeBackup({ pool, dir, env });
    for (const old of listBackups(dir).slice(keep)) rmSync(join(dir, old), { force: true });
    if (store) { await upload(store, made.file); sent = true; await trimOffsite(store, keepOffsite).catch((e) => console.warn("[backup] old copies in the second storage were not removed:", e.message)); }
  } catch (e) { error = made ? new Error(`Saved on this host, but the second copy failed: ${e.message}`) : e; }
  await pool.query(`INSERT INTO backup_runs(ok,file,bytes,tables,rows,offsite,error) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [Boolean(made) && !error, made ? basename(made.file) : null, made?.bytes ?? null, made?.tables ?? null, made?.rows ?? null, sent, error?.message?.slice(0, 400) ?? null]);
  await pool.query(`DELETE FROM backup_runs WHERE finished_at<CURRENT_TIMESTAMP-INTERVAL '90 days'`);
  if (error) throw error;
  return { ...made, offsite: sent };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  process.chdir(root);
  (await import("./load-env.mjs")).loadRootEnv();
  const { pool } = await import("../packages/db/dist/index.js");
  try {
    const r = await runBackup({ pool, dir: join(root, "data/backups") });
    console.log(`[backup] saved ${basename(r.file)}: ${r.tables} tables, ${r.rows} rows, ${(r.bytes / 1e6).toFixed(1)} MB${r.offsite ? ", also in the second storage" : ""}`);
  } catch (e) { console.error("[backup] failed:", e.message); process.exitCode = 1; }
  finally { await pool.end(); }
}
