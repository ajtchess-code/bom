// The bot reports its own problems, and restarts parts that are stuck.
import test from "node:test";
import assert from "node:assert/strict";
import { ALERT_KINDS, alertMessage } from "../../packages/shared/dist/index.js";
import { createAlerts } from "../alerts.mjs";
import { Liveness, OFFLINE_MS, SILENT_MS } from "../liveness.mjs";

const MIN = 60_000;
test("an alert goes to the channel of its kind, once in 15 minutes, and then says how often it happened", async () => {
  let now = 1e12, channels = [{ kind: "CRASH", channel_id: "1" }], broken = false;
  const sent = [], warned = [];
  const { alert } = createAlerts({ token: "t", now: () => now, warn: (m) => warned.push(m), loadChannels: async () => { if (broken) throw new Error("no database"); return channels; }, send: async (url, o) => { sent.push([url, JSON.parse(o.body)]); return { ok: true }; } });
  const crash = () => alert("CRASH", "api", { title: "Stopped", text: "Restarting." });
  assert.equal(await crash(), true); assert.equal(await crash(), false); assert.equal(await crash(), false);
  assert.equal(sent.length, 1); assert.match(sent[0][0], /\/channels\/1\/messages$/); assert.deepEqual(sent[0][1].allowed_mentions, { parse: [] });
  assert.equal(await alert("CRASH", "worker-1", { title: "Other", text: "x" }), true, "another part is another problem");
  now += 16 * MIN; broken = true;
  assert.equal(await crash(), true, "the database may be the thing that is down");
  assert.match(JSON.stringify(sent.at(-1)[1]), /happened 2 more times/); assert.equal(warned.length, 1);
  assert.equal(await alert("BACKUP", "b", { title: "x", text: "y" }), false, "no channel chosen: off");
});
test("an alert that Discord did not take is tried again next time", async () => {
  let ok = false;
  const { alert } = createAlerts({ token: "t", warn() {}, loadChannels: async () => [{ kind: "CRASH", channel_id: "1" }], send: async () => ({ ok, status: 500 }) });
  assert.equal(await alert("CRASH", "a", { title: "x", text: "y" }), false); ok = true;
  assert.equal(await alert("CRASH", "a", { title: "x", text: "y" }), true);
});
test("every kind makes a message that fits Discord", () => {
  for (const k of ALERT_KINDS) { const m = alertMessage({ title: k.label, text: "x".repeat(9000) }); assert.equal(m.flags, 32768); assert.ok(m.components[0].components.every((c) => c.content.length <= 1900)); }
});
test("a silent service is restarted, a busy or new one is not", () => {
  const l = new Liveness(), alive = { bom: "alive" }; let now = 0;
  const pass = (ms, ...names) => { let found = []; for (const end = now + ms; now < end;) { now += 10_000; for (const n of names) l.message(n, alive, now); found.push(...l.check(now)); } return found; };
  l.started("api", now); l.started("controller", now); l.started("quiet", now); l.message("api", alive, now); l.message("controller", alive, now); l.check(now);
  assert.deepEqual(pass(SILENT_MS - 10_000, "api"), []);
  assert.deepEqual(pass(30_000, "api")[0], { name: "controller", why: "silent" }, "and never one that does not report at all");
  l.ended("controller"); assert.deepEqual(pass(MIN, "api"), []);
});
test("a Discord bot that stays disconnected is restarted, a short interruption is not", () => {
  const l = new Liveness(); let now = 0; l.started("controller", 0);
  const pass = (ms, discord) => { const found = []; for (const end = now + ms; now < end;) { now += 10_000; l.message("controller", { bom: "alive", discord }, now); found.push(...l.check(now)); } return found; };
  assert.deepEqual(pass(OFFLINE_MS - 20_000, false), []); assert.deepEqual(pass(20_000, true), []);
  assert.deepEqual(pass(OFFLINE_MS - 20_000, false), []); assert.equal(pass(60_000, false)[0].why, "offline");
});
test("a pause of the whole machine restarts nothing", () => {
  const l = new Liveness(); l.started("api", 0); l.message("api", { bom: "alive", discord: false }, 0); l.check(0);
  assert.deepEqual(l.check(3 * 3_600_000), []); assert.deepEqual(l.check(3 * 3_600_000 + 10_000), []);
});
