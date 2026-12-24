// The "Request VOD review" button in the thread of a clip.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ??= 'postgresql://localhost/none';
const { handleReplayReview } = await import('../../apps/controller/dist/replayClips.js');
const id = 'a'.repeat(22);
function press(customId = 'replay:review:' + id, fail = false) {
  const log = [];
  return { log, customId, guildId: '1', user: { id: '7', toString: () => '<@7>' }, isButton: () => true,
    reply: async (m) => { if (fail) throw new Error('down'); log.push(m); }, message: { edit: async (m) => log.push(m) } };
}
function store() {
  const keys = new Map(), wanted = [];
  return { wanted, set: async (k, v) => (keys.has(k) ? null : (keys.set(k, v), 'OK')), del: async (k) => keys.delete(k), sadd: async (k, v) => wanted.push([k, v]) };
}
test('the role is pinged once for each clip, and the dashboard fetches the clip', async () => {
  const redis = store(), first = press(), second = press();
  assert.equal(await handleReplayReview(first, redis, 'https://d'), true);
  assert.match(first.log[0].content, /<@&1585730565699805275> <@7>/);
  assert.deepEqual(first.log[0].allowedMentions, { parse: [], roles: ['1585730565699805275'] });
  assert.equal(first.log[0].components[0].toJSON().components[0].url, `https://d/dashboard/battle-review?clip=${id}`);
  assert.equal(first.log[1].components[0].toJSON().components[0].disabled, true);
  assert.deepEqual(redis.wanted, [['replay:1:wanted', id]]);
  await handleReplayReview(second, redis, 'https://d');
  assert.equal(second.log.length, 1);
  assert.doesNotMatch(second.log[0].content, /<@&/);
});
test('a failed answer can be tried again, and other buttons are left alone', async () => {
  const redis = store();
  await assert.rejects(handleReplayReview(press(undefined, true), redis, 'https://d'));
  const again = press(); await handleReplayReview(again, redis, 'https://d');
  assert.match(again.log[0].content, /<@&/);
  assert.equal(await handleReplayReview(press('pb:auto:1'), redis, 'https://d'), false);
});
