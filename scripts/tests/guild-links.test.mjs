// The message with the guild's links is posted once and then kept up to date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, MessageFlags } from 'discord.js';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { syncGuildLinks, guildLinksMessage } = await import('../../apps/controller/dist/guildLinks.js');
function server({ refuses = false } = {}) {
  const messages = new Collection(), log = [], flags = (v2) => ({ has: () => v2 });
  const save = (id, body, v2 = true) => {
    const m = { id, author: { id: 'bot' }, flags: flags(v2), embeds: body.embeds ?? [], components: structuredClone(body.components), delete: async () => { log.push('delete'); messages.delete(id); }, edit: async (b) => { if (!v2 && refuses) throw new Error('refused'); log.push('edit'); return save(id, b); } };
    messages.set(id, m); return m;
  };
  const channel = { isTextBased: () => true, send: async (b) => { log.push('send'); assert.equal(b.files[0].name, 'bom-logo.png'); return save('m' + log.length, b); },
    messages: { fetch: async (q) => { if (!q.message) return messages; if (!messages.has(q.message)) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); return messages.get(q.message); } } };
  const keys = new Map();
  return { messages, log, keys, save, client: { user: { id: 'bot' }, channels: { fetch: async (id) => (assert.equal(id, '1580647270033137704'), channel) } }, store: { get: async (k) => keys.get(k) ?? null, set: async (k, v) => keys.set(k, v) } };
}
const all = (x, out = []) => { if (Array.isArray(x)) x.forEach((y) => all(y, out)); else if (x && typeof x === 'object') { if (x.type) out.push(x); Object.values(x).forEach((y) => all(y, out)); } return out; };
test('a Components V2 panel whose buttons open the right sites', () => {
  const m = guildLinksMessage();
  assert.ok(m.flags & MessageFlags.IsComponentsV2); assert.equal(m.embeds, undefined);
  assert.deepEqual(all(m.components).filter((c) => c.type === 2).map((c) => [c.label, c.url]), [
    ['Website', 'https://bandofmisfits.org'], ['Dashboard', 'https://dashboard.bandofmisfits.org'], ['WoSB Wiki', 'https://wosbwiki.org'],
    ['Donate to Support Guild Hosting/Services', 'https://paypal.me/litefootz']]);
  for (const c of all(m.components).filter((c) => c.type === 9)) assert.ok(c.accessory && c.components.length <= 3);
});
test('restarts do not post again, changes are edited in, and a deleted message comes back', async () => {
  const s = server(), run = () => syncGuildLinks(s.client, s.store);
  await run(); await run(); assert.deepEqual(s.log, ['send']);
  s.keys.clear(); await run(); assert.deepEqual(s.log, ['send'], 'found again without the remembered id');
  all(s.messages.first().components).find((c) => c.type === 10).content = 'Old'; await run(); assert.deepEqual(s.log, ['send', 'edit']);
  s.messages.clear(); await run(); assert.deepEqual(s.log, ['send', 'edit', 'send']);
});
test('the embed that is there now becomes the panel, without a second message', async () => {
  for (const refuses of [false, true]) {
    const s = server({ refuses }), row = { type: 1, components: [{ type: 2, style: 5, label: 'Website', url: 'https://bandofmisfits.org' }] };
    s.save('old', { embeds: [{ title: 'Band of Misfits' }], components: [row] }, false);
    await syncGuildLinks(s.client, s.store); await syncGuildLinks(s.client, s.store);
    assert.deepEqual(s.log, refuses ? ['send', 'delete'] : ['edit']); assert.equal(s.messages.size, 1);
  }
});
