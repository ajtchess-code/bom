// The message with the guild's links is posted once and then kept up to date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Collection, MessageFlags } from 'discord.js';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { hostingState, publicName } = await import('../../packages/shared/dist/index.js');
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
  assert.ok(all(m.components).filter((c) => c.type === 2 && c.label !== 'Donate to Support Guild Hosting/Services').every((c) => !c.emoji));
});
const hosting = hostingState('2027-01-01', 19, 25, new Date('2026-12-24T18:00:00Z'));
const donors = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Donor with a long name ' + i, total: 1000 - i }));
const allies = (n) => Array.from({ length: n }, (_, i) => ({ tag: 'T' + i, name: 'A guild with quite a long name, number ' + i, invite: 'https://discord.gg/abc' + i, emoji: '<:guild_t_12345678:123456789012345678>' }));
test('alliance servers, hosting days and donors fit into one message', () => {
  for (const n of [0, 1, 5, 15, 16, 40]) for (const plain of [false, true]) {
    const parts = all(guildLinksMessage({ allies: allies(n), hosting, donors: donors(200) }, plain).components);
    assert.ok(parts.filter((c) => c.type < 100).length <= 40, `${n} guilds: ${parts.length} parts`);
    assert.ok(parts.reduce((s, c) => s + (c.content?.length ?? 0) + (c.items?.reduce((x, i) => x + i.label.length + i.description.length, 0) ?? 0), 0) <= 4000);
    assert.equal(parts.some((c) => c.type === 24), !plain);
    assert.equal(parts.filter((c) => c.url?.includes?.('discord.gg')).length, n > 15 ? 0 : n);
  }
  const text = JSON.stringify(guildLinksMessage({ allies: [], hosting, donors: [] }));
  assert.match(text, /47 days of hosting left/); assert.match(text, /\$25\.00 on hand/); assert.doesNotMatch(text, /lifetime/);
});
test('hosting days: the days until the bill, plus what the donations pay for', () => {
  const on = (day, balance) => hostingState('2027-01-01', 19, balance, new Date(day + 'T18:00:00Z'));
  assert.equal(on('2026-12-24', 0).days, 8); assert.equal(on('2026-12-24', 19).days, 39); assert.equal(on('2026-12-24', 38).coveredUntil, '2027-03-01');
  assert.equal(on('2027-01-01', 0).days, 0); assert.equal(on('2026-12-24', -5).balance, 0);
  assert.equal(hostingState('2027-01-01', 19, 0, new Date('2026-12-25T04:00:00Z')).days, 8, 'late evening in US Central is still the same day');
  assert.equal(publicName('Mary Ann Jones'), 'Mary J.'); assert.equal(publicName('Bob'), 'Bob'); assert.equal(publicName(' '), 'Anonymous');
});
test('without fold-outs in Discord, the donors are written out', async () => {
  const s = server(), data = { allies: [], hosting, donors: donors(2) }, send = s.client.channels.fetch;
  s.client.channels.fetch = async (id) => { const c = await send(id), post = c.send; return { ...c, send: async (b) => { if (all(b.components).some((x) => x.type === 24)) throw Object.assign(new Error('Invalid Form Body'), { code: 50035 }); return post(b); } }; };
  await syncGuildLinks(s.client, s.store, data); await syncGuildLinks(s.client, s.store, data);
  assert.deepEqual(s.log, ['send']); assert.match(JSON.stringify(s.messages.first().components), /Donor with a long name 1/);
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

test('exact hosting days count down on Central dates across DST and stop at zero',()=>{
  const manual=now=>hostingState('2027-04-01',19,38,new Date(now),'2027-03-15');
  assert.equal(manual('2027-03-14T05:59:00Z').days,2);
  assert.equal(manual('2027-03-14T06:00:00Z').days,1);
  assert.equal(manual('2027-03-15T05:00:00Z').days,0);
  assert.equal(manual('2027-03-16T05:00:00Z').days,0);
  const h=manual('2027-03-14T06:00:00Z');
  assert.equal(h.balance,38);
  assert.equal(h.paidUntil,'2027-04-01');
  assert.match(JSON.stringify(guildLinksMessage({allies:[],hosting:h,donors:[]})),/1 day of hosting left/);
});
