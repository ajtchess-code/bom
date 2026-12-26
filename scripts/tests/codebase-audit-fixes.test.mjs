import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:5432/test';
process.env.DISCORD_BOT_TOKEN ??= 'test-token';
process.env.DISCORD_GUILD_ID ??= '100';

const { evaluateRoleAuthority, validateRoleAuthority } = await import('../../apps/api/dist/roleAssign.js');
const { wildcardMatch } = await import('../../apps/api/dist/wiki.js');
const { canDeletePrepReviewSession } = await import('../../apps/api/dist/prepReview.js');
const { makeDiscordScheduler } = await import('../../packages/redis/dist/discordRest.js');

const ADMINISTRATOR = 1n << 3n;
const MANAGE_ROLES = 1n << 28n;

test('evaluateRoleAuthority and validateRoleAuthority enforce hierarchy and privilege limits', () => {
  const guildId = '100';
  const roles = [
    { id: '100', name: '@everyone', position: 0, permissions: '0', managed: false },
    { id: '200', name: 'Member', position: 5, permissions: '0', managed: false },
    { id: '300', name: 'Junior Officer', position: 10, permissions: String(MANAGE_ROLES), managed: false },
    { id: '400', name: 'Senior Officer', position: 15, permissions: String(MANAGE_ROLES), managed: false },
    { id: '500', name: 'Admiral', position: 12, permissions: String(ADMINISTRATOR), managed: false },
    { id: '600', name: 'Bot Integration', position: 8, permissions: '0', managed: true },
    { id: '700', name: 'Bot Role', position: 20, permissions: String(ADMINISTRATOR), managed: false },
  ];

  // Junior officer acting on Senior officer (outranks actor)
  const seniorTargetCtx = evaluateRoleAuthority({
    guildId,
    guildOwnerId: '999',
    roles,
    botRoleIds: ['700'],
    actorId: '11',
    actorRoleIds: ['300'],
    targetId: '22',
    targetRoleIds: ['400'],
  });
  const blockedHigherTarget = validateRoleAuthority(seniorTargetCtx, ['200'], { actorId: '11', targetId: '22' });
  assert.equal(blockedHigherTarget.ok, false);
  assert.equal(blockedHigherTarget.error, 'target_outranks_actor');

  // Junior officer acting on plain member with Member role
  const memberTargetCtx = evaluateRoleAuthority({
    guildId,
    guildOwnerId: '999',
    roles,
    botRoleIds: ['700'],
    actorId: '11',
    actorRoleIds: ['300'],
    targetId: '33',
    targetRoleIds: ['200'],
  });
  assert.equal(validateRoleAuthority(memberTargetCtx, ['200'], { actorId: '11', targetId: '33' }).ok, true);

  // Equal highest role check: actor pos 10 cannot edit target pos 10
  const equalTargetCtx = evaluateRoleAuthority({
    guildId,
    guildOwnerId: '999',
    roles,
    botRoleIds: ['700'],
    actorId: '11',
    actorRoleIds: ['300'],
    targetId: '44',
    targetRoleIds: ['300'],
  });
  assert.equal(validateRoleAuthority(equalTargetCtx, ['200'], { actorId: '11', targetId: '44' }).error, 'target_outranks_actor');

  // Non-owner cannot configure @everyone or managed role or higher/powerful role
  assert.equal(validateRoleAuthority(memberTargetCtx, ['100'], { actorId: '11' }).error, 'role_not_found');
  assert.equal(validateRoleAuthority(memberTargetCtx, ['600'], { actorId: '11' }).error, 'role_not_assignable');
  assert.equal(validateRoleAuthority(memberTargetCtx, ['500'], { actorId: '11' }).error, 'role_not_assignable');

  // Non-owner cannot assign a powerful role even if its position is below actorTop
  const lowPowerRoles = [
    ...roles,
    { id: '250', name: 'Mini Admin', position: 6, permissions: String(ADMINISTRATOR), managed: false },
  ];
  const lowPowerCtx = evaluateRoleAuthority({
    guildId,
    guildOwnerId: '999',
    roles: lowPowerRoles,
    botRoleIds: ['700'],
    actorId: '11',
    actorRoleIds: ['300'],
  });
  assert.equal(validateRoleAuthority(lowPowerCtx, ['250'], { actorId: '11' }).error, 'privileged_role_forbidden');

  // Guild owner can assign/configure powerful roles below botTop and higher config roles when opted in
  const ownerCtx = evaluateRoleAuthority({
    guildId,
    guildOwnerId: '999',
    roles: lowPowerRoles,
    botRoleIds: ['700'],
    actorId: '999',
    actorRoleIds: [],
    targetId: '22',
    targetRoleIds: ['400'],
  });
  assert.equal(validateRoleAuthority(ownerCtx, ['250', '400'], { actorId: '999', targetId: '22' }).ok, true);
  assert.equal(validateRoleAuthority(ownerCtx, ['700'], { actorId: '999', allowOwnerHigherRoles: true }).ok, true);
});

test('wildcardMatch handles wildcards without ReDoS backtracking', () => {
  assert.equal(wildcardMatch('live oak', 'Live Oak Hull'), false);
  assert.equal(wildcardMatch('live*hull', 'Live Oak Hull'), true);
  assert.equal(wildcardMatch('*oak*heavy*', 'Live Oak Heavy Cannon'), true);
  assert.equal(wildcardMatch('*', 'anything'), true);

  const pathologicalPattern = 'a*'.repeat(30) + 'b';
  const pathologicalValue = 'a '.repeat(500) + 'c';
  const started = performance.now();
  const matched = wildcardMatch(pathologicalPattern, pathologicalValue);
  const elapsedMs = performance.now() - started;
  assert.equal(matched, false);
  assert.ok(elapsedMs < 1000, `Expected linear wildcardMatch to complete quickly, took ${elapsedMs}ms`);
});

test('canDeletePrepReviewSession restricts deletion to creator or admin', () => {
  assert.equal(canDeletePrepReviewSession('111', '111', false), true);
  assert.equal(canDeletePrepReviewSession('111', '222', true), true);
  assert.equal(canDeletePrepReviewSession('111', '222', false), false);
  assert.equal(canDeletePrepReviewSession(null, '222', false), false);
});

test('discordRest normalizes minor route parameters and keeps storage keys under 191 chars', async () => {
  const values = new Map();
  const seenKeys = [];
  const store = {
    get: async (k) => values.get(k) ?? null,
    set: async (k, v, ...opts) => {
      seenKeys.push(k);
      if (opts.includes('NX') && values.has(k)) return null;
      values.set(k, v);
      return 'OK';
    },
  };
  const release = async (k, t) => {
    if (values.get(k) === t) values.delete(k);
  };

  let bucketReads = 0;
  const request = makeDiscordScheduler(store, release, async () => {
    bucketReads++;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'x-ratelimit-bucket': 'b'.repeat(250),
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset-after': '0.01',
      },
    });
  });

  await request('https://discord.com/api/v10/guilds/123456789012345678/members/111111111111111111/roles/222222222222222222', {
    method: 'PUT',
    headers: { authorization: 'Bot token-secret' },
  });
  await request('https://discord.com/api/v10/guilds/123456789012345678/members/333333333333333333/roles/444444444444444444', {
    method: 'PUT',
    headers: { authorization: 'Bot token-secret' },
  });

  assert.equal(bucketReads, 2);
  const bucketMappingKeys = seenKeys.filter((k) => k.endsWith(':bucket'));
  assert.equal(new Set(bucketMappingKeys).size, 1, 'Minor parameters (/members/:member/roles/:role) should share one routeKey');
  assert.ok(seenKeys.every((k) => k.length <= 120), 'Every generated live_kv key must fit comfortably within VARCHAR(191)');
});

test('novonode tunnel token extractor supports base64 + and / characters', () => {
  const src = readFileSync(path.resolve('scripts/novonode.mjs'), 'utf8');
  assert.match(src, /eyJ\[A-Za-z0-9\._=\+\/-\]\+/);
  const sample = 'CLOUDFLARE_TOKEN=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.ab+c/def==';
  const match = sample.match(/eyJ[A-Za-z0-9._=+/-]+/);
  assert.equal(match?.[0], 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.ab+c/def==');
});
