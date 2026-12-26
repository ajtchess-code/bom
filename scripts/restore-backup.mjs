// Puts a backup into an EMPTY database. Usage:
//   node scripts/restore-backup.mjs data/backups/bom-….bombackup --into postgresql://user:password@host:5432/newdatabase
// It never writes to a database that already has tables, so it cannot damage the one in use.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { backupKey, readBackup, verify } from "./backup.mjs";

const ident = (s) => `"${String(s).replaceAll('"', '""')}"`;
const column = (c) => `${ident(c.name)} ${c.type}${c.generated ? ` GENERATED ALWAYS AS (${c.default}) STORED` : c.identity ? ` GENERATED ${c.identity === "a" ? "ALWAYS" : "BY DEFAULT"} AS IDENTITY` : c.default ? ` DEFAULT ${c.default}` : ""}${c.notNull ? " NOT NULL" : ""}`;
/** Counters that a default uses have to exist before the column. */
async function counters(client, columns) {
  for (const c of columns) { const m = /^nextval\('([^']+)'::regclass\)$/.exec(c.default ?? ""); if (m) await client.query(`CREATE SEQUENCE IF NOT EXISTS ${m[1]}`); }
}
/** The bot makes some tables and columns while it runs, not in a migration. Returns the links to other tables, for later. */
async function createTable(client, t) {
  await counters(client, t.definition);
  await client.query(`CREATE TABLE public.${ident(t.name)} (${t.definition.map(column).join(", ")})`);
  for (const k of (t.constraints ?? []).filter((k) => k.type !== "f")) await client.query(`ALTER TABLE public.${ident(t.name)} ADD CONSTRAINT ${ident(k.name)} ${k.def}`);
  for (const i of t.indexes ?? []) await client.query(i);
  return (t.constraints ?? []).filter((k) => k.type === "f").map((k) => ({ tbl: "public." + ident(t.name), conname: k.name, def: k.def }));
}
async function addColumns(client, t) {
  const have = new Set((await client.query(`SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped`, ["public." + ident(t.name)])).rows.map((r) => r.attname));
  const missing = t.definition.filter((c) => !have.has(c.name));
  await counters(client, missing);
  for (const c of missing) await client.query(`ALTER TABLE public.${ident(t.name)} ADD COLUMN ${column(c)}`);
}
export async function restore({ file, url, env = process.env, log = console.log }) {
  const { default: pg } = await import("pg"), { from: copyFrom } = await import("pg-copy-streams");
  const secret = backupKey(env).secret;
  // First the whole file: damaged content must not reach the database, not even for a moment.
  await verify(file, secret);
  const pieces = readBackup(file, secret)[Symbol.asyncIterator]();
  const next = async () => { const r = await pieces.next(); if (r.done) throw new Error("The backup ends too early"); return r.value; };
  const head = JSON.parse(String(await next()));
  if (head.version !== 1) throw new Error("This backup was made by a newer version of the bot");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const existing = (await client.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'`)).rows[0].n;
    if (existing) throw new Error(`The target database already has ${existing} tables. Create an empty one and restore into that.`);
    log(`Backup from ${head.createdAt}, ${head.tables} tables. Creating the tables…`);
    // Exactly the migrations the backup had. The bot applies newer ones itself at its next start, to the restored rows.
    const migrate = spawnSync(process.execPath, [fileURLToPath(new URL("../packages/db/dist/migrate.js", import.meta.url))], { env: { ...env, DATABASE_URL: url, BOM_MIGRATE_ONLY: head.migrations.join(",") }, encoding: "utf8" });
    if (migrate.status !== 0) throw new Error("The tables could not be created: " + (migrate.stderr || migrate.stdout).trim().split("\n").slice(-3).join(" "));
    await client.query("BEGIN");
    const has = new Set((await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='public'`)).rows.map((r) => r.tablename));
    const links = (await client.query(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace`)).rows;
    for (const l of links) await client.query(`ALTER TABLE ${l.tbl} DROP CONSTRAINT ${ident(l.conname)}`);
    for (const t of has) await client.query(`ALTER TABLE public.${ident(t)} DISABLE TRIGGER USER`);
    await client.query(`TRUNCATE ${[...has].map((t) => "public." + ident(t)).join(",")}`);
    let rows = 0;
    const newLinks = [];
    for (let i = 0; i < head.tables; i++) {
      const t = JSON.parse(String(await next()));
      if (!has.has(t.name)) newLinks.push(...(await createTable(client, t)));
      else await addColumns(client, t);
      const first = await next();
      if (first === null) continue;
      const into = client.query(copyFrom(`COPY public.${ident(t.name)} (${t.columns.map(ident).join(",")}) FROM STDIN`));
      await pipeline(Readable.from((async function* () { for (let p = first; p !== null; p = await next()) yield p; })(), { objectMode: false }), into);
      rows += into.rowCount ?? 0;
    }
    if (!(await pieces.next()).done) throw new Error("The backup has unexpected content at the end");
    for (const l of [...links, ...newLinks]) await client.query(`ALTER TABLE ${l.tbl} ADD CONSTRAINT ${ident(l.conname)} ${l.def}`);
    for (const t of has) await client.query(`ALTER TABLE public.${ident(t)} ENABLE TRIGGER USER`);
    for (const s of head.sequences) if ((await client.query(`SELECT to_regclass($1) AS r`, ["public." + ident(s.name)])).rows[0].r) await client.query(`SELECT setval($1::regclass,$2::bigint)`, ["public." + ident(s.name), s.value]);
    await client.query("COMMIT");
    log(`Restored ${rows} rows. Point DATABASE_URL at this database and start the bot.`);
    return { rows, tables: head.tables };
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { await client.end(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (await import("./load-env.mjs")).loadRootEnv();
  const args = process.argv.slice(2), at = args.indexOf("--into"), url = at >= 0 ? args.splice(at, 2)[1] : null, [file] = args;
  if (!file || !url) { console.error("Usage: node scripts/restore-backup.mjs <backup file> --into <address of an empty database>"); process.exit(2); }
  try { await restore({ file, url }); } catch (e) { console.error("Not restored:", e.message); process.exit(1); }
}
