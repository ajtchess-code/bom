// White Girl Music: one press replaces the queue and starts the playlist.
import test from "node:test";
import assert from "node:assert/strict";
import { MUSIC_PRESETS, WorkerCommand, musicPreset, presetOrder } from "../../packages/shared/dist/index.js";
import { startPreset } from "../../apps/controller/dist/musicPresets.js";
import { publicRoomPanel, privatePanel } from "../../apps/controller/dist/ui.js";
import { musicDeskPayload } from "../../apps/controller/dist/deskPresentation.js";

const preset = musicPreset("white-girl-music"), room = { id: "room", name: "Deck", voice_channel_id: "vc" };
function bot(state) {
  const b = { queue: ["old 1", "old 2"], log: [] };
  b.deps = { state: async () => state, replaceQueue: async (_r, items) => { b.queue = items; b.log.push("replace"); }, skip: async (w, _r, id) => { b.log.push(`skip ${w} ${id}`); }, playNext: async () => { b.log.push("play"); }, forgetSkipTarget: async () => { b.log.push("forget"); } };
  return b;
}
test("the playlist is 100 different songs in a new order every time", () => {
  assert.equal(preset.tracks.length, 100);
  assert.equal(new Set(preset.tracks.map((t) => t.toLowerCase())).size, 100);
  for (const t of preset.tracks) assert.match(t, /^\S.* - .*\S$/);
  const orders = Array.from({ length: 50 }, () => presetOrder(preset));
  for (const [i, order] of orders.entries()) {
    assert.deepEqual([...order].sort(), [...preset.tracks].sort());
    if (i) { assert.notEqual(order[0], orders[i - 1][0]); assert.notDeepEqual(order, orders[i - 1]); }
  }
  assert.ok(new Set(orders.map((o) => o[0])).size > 20, "any song can open");
  const fixed = () => 0.999999; // the same shuffle twice still opens with another song
  assert.notEqual(presetOrder(preset, fixed)[0], presetOrder(preset, fixed)[0]);
  assert.equal(musicPreset("nope"), null); assert.equal(MUSIC_PRESETS.length, 1);
});
test("pressing it while music plays swaps the queue first, then ends only the song that was playing", async () => {
  const b = bot({ status: "PLAYING", workerId: "3", requestId: "now" });
  assert.equal(await startPreset(b.deps, preset, room, "g", "me", "DISCORD"), 100);
  assert.deepEqual(b.log, ["forget", "replace", "skip 3 now"]);
  assert.equal(b.queue.length, 100); assert.ok(preset.tracks.some((t) => t.replace(" - ", " ") === b.queue[0].query));
  assert.ok(b.queue.every((q) => q.requesterId === "me" && q.voiceChannelId === "vc" && q.source === "PLAYLIST"));
  assert.equal(new Set(b.queue.map((q) => q.requestId)).size, 100);
  assert.equal(WorkerCommand.safeParse({ type: "SKIP", roomId: "room", guildId: "g", expectedRequestId: "now" }).success, true);
});
test("pressing it in a quiet channel starts playing", async () => {
  for (const state of [{ status: "IDLE" }, { status: "ERROR", workerId: "2" }]) { const b = bot(state); await startPreset(b.deps, preset, room, "g", "me", "DASHBOARD"); assert.equal(b.log.at(-1), "play"); }
});
test("the button is on the player, private controls and music desk, within Discord's five-per-row limit", () => {
  const idle = { status: "IDLE", updatedAt: 0 };
  for (const [panel, id] of [[publicRoomPanel(room, idle), "music:whitegirl:room"], [privatePanel(room, idle), "music:whitegirl:room"], [musicDeskPayload("https://x.example"), "console:music:whitegirl"]]) {
    assert.ok(JSON.stringify(panel).includes(id), id);
    const rows = panel.components.flatMap((c) => c.components ?? []).filter((c) => c.type === 1);
    for (const r of rows) assert.ok(r.components.length <= 5);
  }
});
