// Where zod 4 would have behaved differently from zod 3 in a way that members or admins notice.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PlatformSettingsSchema, WorkerCommand } from "../../packages/shared/dist/index.js";
const { z } = createRequire(new URL("../../apps/api/package.json", import.meta.url))("zod");

test("saving one part of the platform settings does not fill in or empty the others", () => {
  const partial = PlatformSettingsSchema.partial();
  assert.deepEqual(partial.parse({ navigation: { hidden: ["wiki"] } }).navigation, { hidden: ["wiki"] }, "the order stays as it was");
  assert.deepEqual(partial.parse({ featureFlags: { music: false } }).featureFlags, { music: false }, "one switch is enough");
  assert.equal(partial.safeParse({ featureFlags: { unknown: true } }).success, false);
  // Everything else is empty, so merging it changes nothing.
  const { configVersion, ...rest } = partial.parse({}); assert.ok(Object.values(rest).every((v) => Object.keys(v ?? {}).length === 0));
});
test("ids from older rows are still accepted", () => {
  assert.ok(z.guid().safeParse("12345678-1234-1234-1234-123456789012").success);
  assert.equal(z.guid().safeParse("nope").success, false);
});
test("a command to a music bot keeps its optional parts optional", () => {
  assert.ok(WorkerCommand.safeParse({ type: "SKIP", roomId: "r", guildId: "g" }).success);
  assert.equal(WorkerCommand.safeParse({ type: "SEEK", roomId: "r", guildId: "g", positionMs: -1 }).success, false);
});
