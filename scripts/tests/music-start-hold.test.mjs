// The first song after joining is loaded on pause and starts when the voice connection is steady.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startHoldMs, steadyVoice } from '../../apps/worker/dist/startHold.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('the hold is 5 seconds unless set, and at most 10', () => {
  for (const [given, ms] of [[undefined, 5000], ['', 5000], ['soon', 5000], ['0', 0], ['-4', 0], ['2500', 2500], ['60000', 10_000]]) assert.equal(startHoldMs(given), ms, String(given));
});
test('the time counts from when the connection is up, and again after it drops', async () => {
  const answers = [false, false, true, true, false, true]; let asked = 0;
  const r = await steadyVoice({ holdMs: 100, maxMs: 2000, askEveryMs: 30, stopped: () => false, connected: async () => answers[Math.min(asked++, answers.length - 1)] });
  assert.ok(r.steady); assert.ok(r.waitedMs >= 230 && r.waitedMs < 2000, String(r.waitedMs)); assert.ok(asked > answers.length);
});
test('a connection that never comes up does not hold the song for ever', async () => {
  const r = await steadyVoice({ holdMs: 50, maxMs: 200, askEveryMs: 20, stopped: () => false, connected: async () => false });
  assert.equal(r.steady, false); assert.ok(r.waitedMs >= 199 && r.waitedMs < 5000, String(r.waitedMs));
});
test('an audio server that gives no answer is trusted after the normal wait', async () => {
  for (const connected of [async () => undefined, async () => { throw new Error('404'); }]) {
    const r = await steadyVoice({ holdMs: 80, maxMs: 1000, askEveryMs: 20, stopped: () => false, connected });
    assert.ok(r.steady && r.waitedMs >= 79 && r.waitedMs < 1000, JSON.stringify(r));
  }
  const hangs = await steadyVoice({ holdMs: 50, maxMs: 200, askEveryMs: 20, stopped: () => false, connected: () => new Promise(() => {}) });
  assert.ok(hangs.waitedMs < 5000, 'a request that hangs does not hang the music');
});
test('it ends early when the song was stopped', async () => {
  let stopped = false; setTimeout(() => { stopped = true; }, 60); const start = Date.now();
  await steadyVoice({ holdMs: 5000, askEveryMs: 20, stopped: () => stopped, connected: async () => true });
  assert.ok(Date.now() - start < 4000); await wait(1);
});
test('the panel says the music is starting, and Stop works meanwhile', async () => {
  const { publicRoomPanel } = await import('../../apps/controller/dist/ui.js'), panel = JSON.stringify(publicRoomPanel({ id: 'r', name: 'Lounge' }, { status: 'BUFFERING', updatedAt: 1 }));
  assert.match(panel, /Starting the music/); assert.doesNotMatch(panel, /Nothing playing/);
  const buttons = JSON.parse(panel).components[0].components.flatMap((c) => c.components ?? []);
  assert.equal(buttons.find((b) => b.custom_id === 'music:stop:r').disabled, false); assert.equal(buttons.find((b) => b.custom_id === 'music:skip:r').disabled, true);
});
