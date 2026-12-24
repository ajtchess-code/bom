// Pictures for role icons, emojis and stickers: right size, right place, still moving, under Discord's limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import UPNG from 'upng-js';
import { convertMedia, kindOf } from '../../apps/api/dist/mediaConvert.js';
import { convertInBackground } from '../../apps/api/dist/media.js';

const colours = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], white: [255, 255, 255] };
/** Four coloured quarters: red green / blue white. */
const quarters = (w, h) => {
  const b = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = y < h / 2 ? (x < w / 2 ? 'red' : 'green') : x < w / 2 ? 'blue' : 'white';
    b.set(colours[c], (y * w + x) * 4);
  }
  return sharp(b, { raw: { width: w, height: h, channels: 4 } });
};
const look = async (file, x, y, page = 0) => {
  const { data, info } = await sharp(file, { page }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 4;
  const [r, g, b, a] = data.subarray(at, at + 4);
  if (a < 20) return 'nothing';
  return Object.keys(colours).find((k) => Math.hypot(colours[k][0] - r, colours[k][1] - g, colours[k][2] - b) < 40) ?? [r, g, b, a].join();
};
const corners = async (file, page) => Promise.all([[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => look(file, x, y, page)));
const noise = (w, h) => { const b = Buffer.alloc(w * h * 4); for (let i = 0; i < b.length; i++) b[i] = i % 4 === 3 ? 255 : Math.random() * 255; return b; };
const gif = (frames, w, h, delay) => sharp(Buffer.concat(frames), { raw: { width: w, height: h * frames.length, channels: 4, pageHeight: h } }).gif({ delay, loop: 0 }).toBuffer();

test('without editing, the whole picture is centred with nothing around it', async () => {
  const r = await convertMedia('STICKER', await quarters(600, 300).png().toBuffer(), null);
  const m = await sharp(r.bytes).metadata();
  assert.deepEqual([m.width, m.height, m.format, r.animated], [320, 320, 'png', false]);
  assert.equal(await look(r.bytes, 0.5, 0.1), 'nothing');
  assert.equal(await look(r.bytes, 0.25, 0.35), 'red');
  assert.equal(await look(r.bytes, 0.75, 0.65), 'white');
});
test('the chosen square is cut out exactly', async () => {
  const source = await quarters(400, 400).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  const r = await convertMedia('EMOJI', source, { x: 200, y: 0, size: 200, rotate: 0, flip: false });
  assert.deepEqual(await corners(r.bytes), ['green', 'green', 'green', 'green']);
  const half = await convertMedia('ROLE_ICON', source, { x: 100, y: -100, size: 200, rotate: 0, flip: false });
  assert.deepEqual(await corners(half.bytes), ['nothing', 'nothing', 'red', 'green']);
  assert.equal((await sharp(half.bytes).metadata()).width, 64);
});
test('turning comes before mirroring, as in the editor', async () => {
  const source = await quarters(300, 300).png().toBuffer(), all = { x: 0, y: 0, size: 300 };
  assert.deepEqual(await corners((await convertMedia('EMOJI', source, { ...all, rotate: 90, flip: false })).bytes), ['blue', 'red', 'white', 'green']);
  assert.deepEqual(await corners((await convertMedia('EMOJI', source, { ...all, rotate: 90, flip: true })).bytes), ['red', 'blue', 'green', 'white']);
  assert.deepEqual(await corners((await convertMedia('EMOJI', source, { ...all, rotate: 180, flip: false })).bytes), ['white', 'blue', 'green', 'red']);
});
test('a moving picture keeps moving at the same speed, also when turned and cut', async () => {
  const w = 240, h = 120, one = await quarters(w, h).raw().toBuffer(), two = await quarters(w, h).flop().raw().toBuffer();
  const source = await gif([one, two, one, two], w, h, [100, 200, 300, 400]);
  const emoji = await convertMedia('EMOJI', source, { x: 0, y: 0, size: 120, rotate: 0, flip: false });
  const m = await sharp(emoji.bytes, { animated: true }).metadata();
  assert.deepEqual([emoji.mime, m.pages, m.pageHeight, m.width, m.delay], ['image/gif', 4, 128, 128, [100, 200, 300, 400]]);
  assert.deepEqual(await corners(emoji.bytes, 0), ['red', 'red', 'blue', 'blue']);
  assert.deepEqual(await corners(emoji.bytes, 1), ['green', 'green', 'white', 'white']);
  const sticker = await convertMedia('STICKER', source, null);
  assert.equal(kindOf(sticker.bytes), 'apng');
  const back = UPNG.decode(new Uint8Array(sticker.bytes).buffer);
  assert.deepEqual([back.width, back.height, back.frames.map((f) => f.delay)], [320, 320, [100, 200, 300, 400]]);
  // And an APNG can come in too.
  const again = await convertMedia('EMOJI', sticker.bytes, { x: 0, y: 0, size: 320, rotate: 90, flip: false });
  assert.equal((await sharp(again.bytes, { animated: true }).metadata()).pages, 4);
});
test('busy pictures and animations are brought under the limit', async () => {
  const still = await convertMedia('STICKER', await sharp(noise(400, 400), { raw: { width: 400, height: 400, channels: 4 } }).png().toBuffer(), null);
  assert.ok(still.bytes.length <= 512 * 1024, String(still.bytes.length));
  const frames = Array.from({ length: 24 }, () => noise(100, 100));
  const moving = await convertMedia('EMOJI', await gif(frames, 100, 100, frames.map(() => 50)), null);
  const m = await sharp(moving.bytes, { animated: true }).metadata();
  assert.ok(moving.bytes.length <= 256 * 1024 && m.pages > 1, `${moving.bytes.length} ${m.pages}`);
  assert.equal(m.delay.reduce((a, b) => a + b, 0), 24 * 50);
});
test('a sticker is cut at five seconds', async () => {
  const f = await quarters(64, 64).raw().toBuffer(), g = await quarters(64, 64).flop().raw().toBuffer();
  const r = await convertMedia('STICKER', await gif(Array.from({ length: 80 }, (_, i) => (i % 2 ? f : g)), 64, 64, Array(80).fill(100)), null);
  assert.equal(r.trimmed, true);
  assert.equal(UPNG.decode(new Uint8Array(r.bytes).buffer).frames.reduce((n, x) => n + x.delay, 0), 5000);
});
test('other files are refused with a clear message, also from the background', async () => {
  await assert.rejects(convertMedia('EMOJI', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), null), /Choose a PNG/);
  await assert.rejects(convertInBackground('EMOJI', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(50)]), null), (e) => e.statusCode === 400);
  const ok = await convertInBackground('EMOJI', await quarters(50, 50).png().toBuffer(), null);
  assert.ok(Buffer.isBuffer(ok.bytes) && ok.edge === 128);
});
