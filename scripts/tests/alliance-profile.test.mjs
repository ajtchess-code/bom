// Guild invites and logos, against a real database: the routes are tested elsewhere with stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, stat, unlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

process.env.DATABASE_URL = 'postgres://example@localhost:1/example';
process.env.DISCORD_BOT_TOKEN ??= 'test';
process.env.DISCORD_GUILD_ID ??= 'g';
const { pool, db } = await import('../../packages/db/dist/index.js');
const { profiles, restoreLogos } = await import('../../apps/api/dist/allianceProfile.js');

test('profiles are read for the asked guilds only, and logos stay on disk', async (t) => {
  const pg = new PGlite(), home = process.cwd(), query = pool.query;
  t.after(async () => { process.chdir(home); pool.query = query; await pg.close(); await pool.end(); });
  const sql = await readFile(new URL('../../packages/db/migrations/196_alliance_profiles_donations.sql', import.meta.url), 'utf8');
  await pg.exec(sql.slice(0, sql.indexOf('CREATE TABLE IF NOT EXISTS hosting_settings')));
  pool.query = async (s, a) => { const r = await pg.query(s, a); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; };
  const file = 'a'.repeat(64) + '.png';
  await db.query(`INSERT INTO alliance_guild_profiles(guild_id,role_id,tag,invite_code,invite_name,logo,logo_file) VALUES('g','1','DED','abc','Dread',$1,$2),('g','2','PAL','xyz','Pals',NULL,NULL)`, [Buffer.from([1, 2]), file]);
  assert.deepEqual([...(await profiles('g', ['1']))], [['1', { invite: 'https://discord.gg/abc', inviteName: 'Dread', logo: `/pb-art/${file}` }]]);
  assert.equal((await profiles('g', [])).size, 0); assert.equal((await profiles('g', ['1', '2'])).size, 2);

  process.chdir(await mkdtemp(join(tmpdir(), 'bom-logos-')));
  await restoreLogos('g'); const path = join('data', 'pb-art', file);
  assert.deepEqual([...await readFile(path)], [1, 2]);
  // The bot removes pictures that were not used for 45 days. Logos must never look unused.
  const old = new Date(Date.now() - 60 * 86400_000); await utimes(path, old, old); await restoreLogos('g');
  assert.ok(Date.now() - (await stat(path)).mtimeMs < 60_000);
  await unlink(path); await restoreLogos('g'); assert.deepEqual(await readdir(join('data', 'pb-art')), [file]);
});
