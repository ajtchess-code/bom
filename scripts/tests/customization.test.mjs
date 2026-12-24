// Role, emoji and sticker requests: the message Admiralty sees, and names that are already taken.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { HOLOGRAPHIC, finishReview, logApproval, placeBelow, postReview, roleColours, swatch } = await import('../../apps/api/dist/customization.js');

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace('https://discord.com/api/v10', ''), method = init.method ?? 'GET';
  const body = init.body instanceof FormData ? JSON.parse(init.body.get('payload_json')) : init.body ? JSON.parse(init.body) : null;
  calls.push({ method, path, body, files: init.body instanceof FormData ? [...init.body.keys()].filter((k) => k.startsWith('files')).length : 0 });
  if (method === 'GET' && path.includes('/messages/')) return Response.json({ embeds: [{ title: 'New emoji request', fields: [{ name: 'Name', value: 'x' }], image: { url: 'https://cdn.discordapp.com/attachments/1/2/preview.gif?ex=9' } }] });
  if (method === 'GET') return Response.json({ nick: 'Kai', user: { id: '300000000000000001' } });
  return Response.json({ id: '55' });
};
const base = { userId: '300000000000000001', title: 'New emoji request', fields: [['Name', 'x']], colour: 1 };

test('the review message carries the picture, both buttons and only the reviewer ping', async () => {
  calls.length = 0;
  const settings = { custom_role_approval_channel_id: '10', custom_role_approval_role_id: '20' };
  assert.equal(await postReview('1', settings, { ...base, kind: 'media', id: 'abcdefgh-1', image: Buffer.from('GIF'), imageType: 'gif' }), '55');
  const sent = calls.find((c) => c.method === 'POST');
  assert.deepEqual([sent.path, sent.files, sent.body.embeds[0].image.url], ['/channels/10/messages', 1, 'attachment://preview.gif']);
  assert.deepEqual(sent.body.components[0].components.map((c) => c.custom_id), ['membership:media:approve:abcdefgh-1', 'membership:media:decline:abcdefgh-1']);
  assert.deepEqual(sent.body.allowed_mentions, { parse: [], roles: ['20'] });
});
test('a decision removes the buttons and keeps the picture', async () => {
  calls.length = 0;
  await finishReview('10', '55', false, '77', 'Too dark');
  const { body } = calls.at(-1);
  assert.deepEqual(body.components, []);
  assert.equal(body.embeds[0].image.url, 'attachment://preview.gif');
  assert.deepEqual(body.embeds[0].fields.slice(1).map((f) => [f.name, f.value]), [['Declined by', '<@77>'], ['Reason', 'Too dark']]);
});
test('approvals are logged in the channel for their kind', async () => {
  for (const [kind, channel] of [['media', '1585728901227880598'], ['role', '1585729019712901160']]) {
    calls.length = 0;
    await logApproval(kind, { ...base, reviewerId: '77' });
    assert.equal(calls.at(-1).path, `/channels/${channel}/messages`);
    assert.deepEqual(calls.at(-1).body.allowed_mentions, { parse: [] });
  }
});
test('colors are described as they will look', async () => {
  assert.deepEqual(roleColours({ primary_color: 0xff }).stops, ['#0000FF']);
  assert.equal(roleColours({ primary_color: 0xff0000, secondary_color: 0xff, gradient_direction: 'RIGHT_TO_LEFT' }).text, '#0000FF to #FF0000');
  assert.equal(roleColours({ ...HOLOGRAPHIC }).text, 'Holographic');
  assert.equal((await swatch(['#ff0000', '#00ff00'])).subarray(1, 4).toString(), 'PNG');
});
test('custom roles never get permissions', async () => {
  const code = await readFile(new URL('../../apps/api/src/membership.ts', import.meta.url), 'utf8');
  assert.match(code, /\.\.\.payload,permissions:'0'\}\)/);
});
test('a custom role goes directly below the chosen role', () => {
  const roles = (o) => Object.entries(o).map(([id, position]) => ({ id, position }));
  const after = (list, moves) => { const m = new Map(moves.map((x) => [x.id, x.position])); return list.map((r) => ({ ...r, position: m.get(r.id) ?? r.position })).sort((a, b) => b.position - a.position).map((r) => r.id); };
  const list = roles({ 1: 0, 90: 1, 20: 2, 30: 3, 40: 4, 50: 5 });
  const moves = placeBelow(list, '90', '40');
  assert.deepEqual(after(list, moves), ['50', '40', '90', '30', '20', '1']);
  assert.ok(!moves.some((m) => m.id === '40' || m.id === '50'), 'roles above it are not touched');
  assert.deepEqual(after(list, placeBelow(list, '50', '30')), ['40', '30', '50', '20', '90', '1']);
  assert.deepEqual(placeBelow(roles({ 1: 0, 90: 1, 40: 4, 50: 9 }), '90', '40'), [], 'gaps in the numbers do not matter');
  assert.deepEqual(placeBelow(roles({ 1: 0, 90: 1, 20: 3, 40: 4, 50: 9 }), '90', '40'), [{ id: '20', position: 1 }, { id: '90', position: 3 }]);
  assert.deepEqual(placeBelow(list, '30', '40'), [], 'already there');
  assert.deepEqual(placeBelow(list, '90', '77'), [], 'the role above no longer exists');
});
