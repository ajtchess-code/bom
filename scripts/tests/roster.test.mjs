// The guild roster and the alliance roster.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
process.env.DISCORD_BOT_TOKEN ??= 'none';
process.env.DISCORD_GUILD_ID ??= '1';
const { rosterGroups } = await import('../../apps/api/dist/roster.js');
after(() => setTimeout(() => process.exit(), 50));
const roles = [['admiral', 9], ['officer', 7], ['bom', 3], ['kkg', 2], ['ded', 2], ['alliance', 1], ['1', 0]].map(([id, position]) => ({ id, name: id.toUpperCase(), color: position === 9 ? 0xff : 0, position }));
const m = (id, own, more = {}) => ({ user: { id, username: id, global_name: null, bot: false, ...more }, nick: null, roles: own, joined_at: null });

test('the guild roster has only guild members, highest role first, without the member role repeated', () => {
  const [g] = rosterGroups([m('zoe', ['bom']), m('ann', ['bom', 'officer']), m('kai', ['bom', 'admiral']), m('ally', ['kkg', 'alliance']), m('bot', ['bom'], { bot: true })], roles, [{ key: 'bom', name: 'BOM', roles: ['bom'] }], [['Officer', ['admiral', 'officer']]], new Set(['zoe']), ['bom']);
  assert.deepEqual(g.members.map((x) => [x.id, x.role, x.marks]), [['kai', 'ADMIRAL', ['Officer']], ['ann', 'OFFICER', ['Officer']], ['zoe', null, ['Away']]]);
  assert.deepEqual([g.members[0].color, g.members[1].color], ['#0000ff', null]);
});
test('the alliance roster lists each guild, also one without members, and someone in two guilds in both', () => {
  const groups = rosterGroups([m('a', ['kkg', 'alliance']), m('b', ['kkg', 'ded'])], roles, ['ded', 'kkg', 'new'].map((r) => ({ key: r, name: r, roles: [r] })), [], new Set(), ['alliance', 'kkg', 'ded']);
  assert.deepEqual(groups.map((g) => [g.name, g.members.map((x) => x.id)]), [['ded', ['b']], ['kkg', ['a', 'b']], ['new', []]]);
  assert.deepEqual(rosterGroups([m('a', ['kkg']), m('z', ['kkg', 'alliance'])], roles, [{ key: 'k', name: 'k', roles: ['kkg'] }], [['Leader', ['alliance']]], new Set())[0].members.map((x) => x.id), ['z', 'a'], 'leaders first');
  assert.ok(groups.flatMap((g) => g.members).every((x) => x.role === null));
});
