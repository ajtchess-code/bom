// Leaving an audio server that stutters or is gone, and going on where the song was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import { AudioServers, keepServers } from '../../apps/worker/dist/audioServers.js';
const node = (name, o = {}) => ({ name, state: 1, penalties: 0, rest: { destroyPlayer: async () => o.log?.push('leave ' + name) }, ...o });
test('a server that stuttered is used last for ten minutes', () => {
  let now = 0; const s = new AudioServers(() => now), a = node('a'), b = node('b', { penalties: 50 }), gone = node('c', { state: 3 });
  assert.equal(s.rank([b, a, gone])[0], a);
  s.markBad('a');
  assert.deepEqual(s.rank([a, b, gone]).map((n) => n.name), ['b', 'a']);
  assert.equal(s.better([a, b, gone], 'a'), b); assert.equal(s.better([a, gone], 'a'), null);
  s.markBad('b'); assert.equal(s.better([a, b], 'a'), null, 'no move between two bad servers');
  now = 11 * 60_000; assert.equal(s.rank([b, a])[0], a);
});
test('the song goes on from the same place, and moves are not repeated at once', async () => {
  let now = 1000; const log = [], s = new AudioServers(() => now), a = node('a', { log }), b = node('b', { log });
  const player = { node: a, guildId: 'g', position: 60_000, resume: async (o) => log.push([player.node.name, o.position]) };
  assert.ok(s.mayMove()); assert.equal(await s.move(player, b, 1500), true);
  assert.deepEqual(log, ['leave a', ['b', 61_500]]); assert.ok(s.moving.has(player)); assert.ok(!s.mayMove());
  now += 3 * 60_000; assert.ok(s.mayMove());
});
test('a server that is gone does not hold up the move, and a failed move goes back', async () => {
  const s = new AudioServers(), b = node('b'), dead = node('a', { state: 3, rest: { destroyPlayer: () => new Promise(() => {}) } });
  const player = { node: dead, guildId: 'g', position: 5, resume: async () => {} }, start = Date.now();
  assert.equal(await s.move(player, b), true); assert.ok(Date.now() - start < 1200);
  const a = node('a'), tries = [], second = { node: a, guildId: 'g', position: 5, resume: async () => { tries.push(second.node.name); if (second.node.name === 'b') throw new Error('refused'); } };
  assert.equal(await s.move(second, b), false); assert.deepEqual(tries, ['b', 'a']);
});
test('the library still forgets a server that restarted, which the worker repairs by adding it again', { timeout: 20_000 }, async () => {
  const require = createRequire(new URL('../../apps/worker/package.json', import.meta.url)), { Shoukaku, Connector } = require('shoukaku'), { WebSocketServer } = require('ws');
  let running; const port = 24571, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const start = () => new Promise((r) => { const h = http.createServer((q, a) => a.end('{}')), w = new WebSocketServer({ server: h }); w.on('connection', (c) => c.send(JSON.stringify({ op: 'ready', resumed: false, sessionId: 's' }))); running = { h, w }; h.listen(port, r); });
  const stop = () => { for (const c of running.w.clients) c.terminate(); running.w.close(); running.h.closeAllConnections(); running.h.close(); };
  class Fake extends Connector { getId() { return '1'; } sendPacket() {} listen(n) { setTimeout(() => this.ready(n), 20); } }
  const server = { name: 'primary', url: `127.0.0.1:${port}`, auth: 'x' }; await start();
  const s = new Shoukaku(new Fake({}), [server], { reconnectTries: 5, reconnectInterval: 0.2 }); s.on('error', () => {});
  const quiet = () => {}; process.on('unhandledRejection', quiet);
  const until = async (ready) => { for (let i = 0; i < 100 && !ready(); i++) await wait(100); };
  await until(() => s.nodes.get('primary')?.state === 1); assert.equal(s.nodes.get('primary')?.state, 1);
  const lost = [], watch = keepServers(s, [server], (n) => lost.push(n), 100);
  stop(); await wait(300); await start(); await until(() => lost.length && s.nodes.get('primary')?.state === 1);
  assert.equal(s.nodes.get('primary')?.state, 1, 'connected again after a restart');
  assert.ok(lost.includes('primary'), 'if this fails, the library is fixed and keepServers can go');
  stop(); process.off('unhandledRejection', quiet); clearInterval(watch); setTimeout(() => process.exit(), 100);
});
