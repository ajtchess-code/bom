// Soundboard clips: what Discord accepts, and the request from upload to the finished sound.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Mp3Encoder } from '@breezystack/lamejs';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { readSound, SOUND_SLOTS } = await import('../../apps/api/dist/sound.js');
const { postReview, customizationContext } = await import('../../apps/api/dist/customization.js');
after(() => setTimeout(() => process.exit(), 50));

function mp3(seconds, rate = 44100, kbps = 192, channels = 2) {
  const e = new Mp3Encoder(channels, rate, kbps), n = Math.floor(seconds * rate), wave = Int16Array.from({ length: n }, (_, i) => Math.sin(i / 20) * 9000), out = [];
  for (let i = 0; i < n; i += 1152) out.push(Buffer.from(e.encodeBuffer(wave.subarray(i, i + 1152), channels === 2 ? wave.subarray(i, i + 1152) : undefined)));
  return Buffer.concat([...out, Buffer.from(e.flush())]);
}
function ogg(seconds, opus = false) {
  const page = (granule, body) => { const h = Buffer.alloc(28); h.write('OggS'); h.writeBigInt64LE(BigInt(granule), 6); h[26] = 1; h[27] = body.length; return Buffer.concat([h, body]); };
  const head = Buffer.alloc(30);
  if (opus) { head.write('OpusHead'); head[8] = 1; head.writeUInt16LE(312, 10); } else { head.write('\x01vorbis', 'latin1'); head.writeUInt32LE(44100, 12); }
  return Buffer.concat([page(0, head), page(Math.round(seconds * (opus ? 48000 : 44100)) + (opus ? 312 : 0), Buffer.alloc(40))]);
}
test('the length of MP3 and OGG files is read from the file itself', () => {
  for (const [bytes, want, mime] of [[mp3(3), 3, 'audio/mpeg'], [mp3(2, 48000, 128, 1), 2, 'audio/mpeg'], [mp3(4, 22050, 64, 1), 4, 'audio/mpeg'], [ogg(5.2), 5.2, 'audio/ogg'], [ogg(1.5, true), 1.5, 'audio/ogg']]) {
    const s = readSound(bytes);
    assert.equal(s.mime, mime);
    assert.ok(Math.abs(s.seconds - want) < 0.12, `${s.seconds} instead of ${want}`);
  }
  const tag = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 7, 0x68]), Buffer.alloc(1000, 0xff), mp3(2)]);
  assert.ok(Math.abs(readSound(tag).seconds - 2) < 0.12, 'a tag in front does not count');
});
test("the page's longest cut fits, and anything Discord would refuse is refused with a reason", () => {
  assert.ok(readSound(mp3(5.1)).seconds <= 5.2, 'what the page cuts to');
  assert.throws(() => readSound(mp3(5.6)), /5\.\d seconds long/);
  assert.throws(() => readSound(ogg(9)), /9\.0 seconds long/);
  assert.throws(() => readSound(Buffer.alloc(600 * 1024, 1)), /512 KB/);
  for (const junk of [Buffer.from('RIFF....WAVEfmt '), Buffer.from('OggS'), Buffer.alloc(0), Buffer.alloc(5000, 0xff)]) assert.throws(() => readSound(junk), /MP3 or OGG/);
});
test('officers can listen in Discord, and the page knows the free slots', async () => {
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/api/v10', '');
    if (init.body instanceof FormData) { sent.push({ path, body: JSON.parse(init.body.get('payload_json')), files: await Promise.all([...init.body.keys()].filter((k) => k.startsWith('files')).map(async (k) => [init.body.get(k).name, init.body.get(k).size])) }); return Response.json({ id: '9' }); }
    if (path.endsWith('/soundboard-sounds')) return Response.json({ items: [{ sound_id: '77', name: 'Horn', volume: 0.5, emoji_name: '📯' }] });
    if (path.endsWith('/emojis') || path.endsWith('/stickers')) return Response.json([]);
    if (path === '/users/@me/guilds') return Response.json([]);
    if (path.includes('/members/')) return Response.json({ nick: 'Kai', user: { id: '300000000000000001' } });
    return Response.json({ id: '1', name: 'BOM', premium_tier: 3, features: [] });
  };
  const bytes = mp3(1);
  await postReview('1', { custom_role_approval_channel_id: '10' }, { kind: 'media', id: 'abcdefgh', userId: '300000000000000001', title: 'New soundboard clip request', fields: [['Name', 'Horn']], colour: 1, sound: { bytes, mime: 'audio/mpeg' } });
  assert.deepEqual(sent[0].files, [['clip.mp3', bytes.length]]);
  assert.equal(sent[0].body.embeds[0].image, undefined);
  const c = await customizationContext('1', '300000000000000001');
  assert.equal(c.free.sound, SOUND_SLOTS[3] - 1);
  assert.deepEqual(c.sounds, [{ id: '77', name: 'Horn', volume: 0.5, emoji: { char: '📯', name: '📯' } }]);
});
