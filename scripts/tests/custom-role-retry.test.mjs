// A custom role whose approval stops halfway: the next try has to finish the same role.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readdir, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import Fastify from 'fastify';
import {PGlite} from '@electric-sql/pglite';
import {loadModules} from './helpers/loadModules.mjs';

const root = new URL('../../', import.meta.url);

test('a failed approval can be repeated without a second role', async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const folder = new URL('packages/db/migrations/', root);
  for (const f of (await readdir(folder)).filter((f) => f.endsWith('.sql')).sort()) await pg.exec(await readFile(new URL(f, folder), 'utf8'));
  const query = async (sql, values = []) => {
    const r = await pg.query(sql, values.map((v) => (v === undefined ? null : v && typeof v === 'object' ? JSON.stringify(v) : v)));
    return {rows: r.rows, rowCount: r.affectedRows || r.rows.length};
  };
  const roles = [{id: '1', name: '@everyone', position: 0}], calls = [];
  let away = true;
  const fetch = async (url, init = {}) => {
    const path = String(url).replace('https://discord.com/api/v10', ''), method = init.method ?? 'GET';
    calls.push(`${method} ${path}`);
    if (path.endsWith('/roles') && method === 'POST') { const role = {id: '77', position: 1, ...JSON.parse(init.body)}; roles.push(role); return Response.json(role); }
    if (path.endsWith('/roles')) return Response.json(roles);
    if (path.includes('/roles/77') && path.includes('/members/') && away) return Response.json({message: 'Unknown Member'}, {status: 404});
    return method === 'PUT' ? new Response(null, {status: 204}) : Response.json({id: '77', user: {id: '300000000000000001'}});
  };
  const context = vm.createContext({console: {...console, warn() {}}, process: {env: {DISCORD_BOT_TOKEN: 'x'}}, Buffer, URL, URLSearchParams, AbortSignal, Headers, FormData, Blob, fetch, setTimeout, clearTimeout});
  const m = await loadModules(fileURLToPath(new URL('apps/api/dist/membership.js', root)), {
    context,
    replace: (s) => ({
      '@bom/db': {db: {query}, many: async (...a) => (await query(...a)).rows, oneOrNone: async (...a) => (await query(...a)).rows[0] ?? null, discordDmsMuted: async () => true},
      './authz.js': {hasDashboardAdminAccess: async () => true, discordAccess: async () => ({roles: []}), discordContext: async () => ({})},
      './roleAssign.js': {checkAssignableRoles: async () => ({ok: true}), getRoleAuthorityContext: async () => ({}), validateRoleAuthority: () => ({ok: true})},
      './dmDelivery.js': {sendApiDm: async () => ({})}, './media.js': {convertInBackground: async () => ({})},
    })[s],
  });
  const app = Fastify();
  t.after(() => app.close());
  m.registerMembershipRoutes(app, {guildId: 'g', requireMember: async () => ({member: true}), requireAdmin: async () => true, userId: () => '300000000000000001'});
  await query(`INSERT INTO membership_settings(guild_id,custom_roles_enabled) VALUES('g',TRUE)`);
  const made = await app.inject({method: 'POST', url: '/v1/membership/custom-roles', payload: {name: 'Storm', primaryColor: '#112233'}});
  assert.equal(made.statusCode, 200, made.body);
  const decide = () => app.inject({method: 'POST', url: `/v1/membership/custom-roles/${made.json().id}/decision`, payload: {approved: true}});

  const first = await decide();
  assert.equal(first.statusCode, 409);
  assert.match(first.json().error, /Unknown Member/, 'Discord says why');
  away = false;
  const second = await decide();
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().roleId, '77');
  assert.equal(calls.filter((c) => c === 'POST /guilds/g/roles').length, 1, 'one role was made');
});
