// The message with the guild's links is posted once and then kept up to date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection } from 'discord.js';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { syncGuildLinks, guildLinksMessage } = await import('../../apps/controller/dist/guildLinks.js');
const raw = (x) => x.toJSON?.() ?? x;
function server() {
  const messages = new Collection(), log = [];
  const save = (id, body) => {
    const m = { id, author: { id: 'bot' }, embeds: body.embeds.map(raw).map((e) => ({ ...e, type: 'rich', thumbnail: { url: 'https://cdn/x.png', width: 520 } })), components: body.components.map(raw), edit: async (b) => (log.push('edit'), save(id, b)) };
    messages.set(id, m); return m;
  };
  const channel = { isTextBased: () => true, send: async (b) => { log.push('send'); assert.equal(b.files[0].name, 'bom-logo.png'); return save('m' + log.length, b); },
    messages: { fetch: async (q) => { if (!q.message) return messages; if (!messages.has(q.message)) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); return messages.get(q.message); } } };
  const keys = new Map();
  return { messages, log, keys, client: { user: { id: 'bot' }, channels: { fetch: async (id) => (assert.equal(id, '1580647270033137704'), channel) } }, store: { get: async (k) => keys.get(k) ?? null, set: async (k, v) => keys.set(k, v) } };
}
test('the buttons open the right sites', () => {
  assert.deepEqual(guildLinksMessage().components.map(raw).flatMap((r) => r.components.map((c) => [c.label, c.url])), [
    ['Website', 'https://bandofmisfits.org'], ['Dashboard', 'https://dashboard.bandofmisfits.org'], ['WoSB Wiki', 'https://wosbwiki.org'],
    ['Donate to Support Guild Hosting/Services', 'https://paypal.me/litefootz']]);
});
test('restarts do not post again, changes are edited in, and a deleted message comes back', async () => {
  const s = server(), run = () => syncGuildLinks(s.client, s.store);
  await run(); await run(); assert.deepEqual(s.log, ['send']);
  s.keys.clear(); await run(); assert.deepEqual(s.log, ['send'], 'found again without the remembered id');
  s.messages.first().embeds[0].title = 'Old'; await run(); assert.deepEqual(s.log, ['send', 'edit']);
  s.messages.clear(); await run(); assert.deepEqual(s.log, ['send', 'edit', 'send']);
});
