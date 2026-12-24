// Changelogs are posted once each, in order, with a thread for comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { EmbedBuilder } from 'discord.js';
const root = new URL('../../', import.meta.url), pg = new PGlite();
await pg.exec((await readFile(new URL('packages/db/migrations/191_changelog.sql', root), 'utf8')).replace(/DELETE FROM dashboard[^;]*;/, ''));
const db = { query: async (s, a) => { const r = await pg.query(s, a); return { ...r, rowCount: r.affectedRows ?? r.rows.length }; } }, oneOrNone = async (s, a) => (await db.query(s, a)).rows[0] ?? null;
const src = stripTypeScriptTypes(await readFile(new URL('apps/controller/src/changelog.ts', root), 'utf8')).replace(/^import .*;\n/gm, '').replace(/^const folder=.*$/m, 'const folder=null;').replace(/export /g, '');
const { postChangelogs, changelogs } = Function('createHash', 'readFile', 'readdir', 'EmbedBuilder', 'db', 'oneOrNone', 'process', src + ';return {postChangelogs,changelogs};')(createHash, fs.readFile, fs.readdir, EmbedBuilder, db, oneOrNone, { env: {} });
test('posts each once, in order, and edits a changed one', async () => {
  const dir = await mkdtemp('/tmp/changelog-'), url = pathToFileURL(dir + '/'), log = [], messages = new Map();
  let down = false;
  const channel = { send: async (b) => { if (down) throw new Error('down'); const e = b.embeds[0].toJSON(), id = String(messages.size + 1); log.push(['send', e.title]); const m = { id, startThread: async (t) => log.push(['thread', t.name]), edit: async (x) => log.push(['edit', x.embeds[0].toJSON().description]) }; messages.set(id, m); return m; }, messages: { fetch: async (id) => messages.get(id) } };
  const run = () => postChangelogs({ channels: { fetch: async (id) => (assert.equal(id, '1585740275656167526'), channel) } }, 'g', url);
  for (const [n, t] of [['10', 'ten'], ['2', 'two'], ['1', 'one']]) await writeFile(`${dir}/${n}.md`, t);
  await writeFile(`${dir}/README.md`, 'not a changelog');
  await run(); await Promise.all([run(), run()]);
  assert.deepEqual(log, [1, 2, 10].flatMap((n) => [['send', `Changelog #${n}`], ['thread', `Changelog #${n}`]]));
  await writeFile(`${dir}/2.md`, 'two, fixed'); await run(); await run();
  assert.deepEqual(log.slice(6), [['edit', 'two, fixed']]);
  await writeFile(`${dir}/11.md`, 'eleven'); down = true; await assert.rejects(run()); down = false; await run();
  assert.deepEqual(log.slice(7), [['send', 'Changelog #11'], ['thread', 'Changelog #11']], 'a failed post is tried again');
});
test('every changelog in the repository is brief and numbered without gaps', async () => {
  const all = await changelogs(new URL('data/changelog/', root));
  assert.deepEqual(all.map((c) => c.number), all.map((_, i) => i + 1));
  for (const { number, text } of all) assert.ok(text.length <= 2000, `#${number} is too long`);
});
