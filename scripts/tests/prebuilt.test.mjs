// The host may use GitHub's build only when it was made from exactly the same files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PARTS, install, sourceHash, stampBuild, usePrebuilt } from "../prebuilt.mjs";

const put = async (file, text) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, text); };
test("the source value changes with every file that is built, and with nothing else", () => {
  const files = { "apps/api/src/a.ts": "1", "packages/db/src/b.ts": "2", "package.json": "{}", "README.md": "x", "docs/a.md": "y" };
  const hash = (f) => sourceHash(Object.keys(f), (n) => f[n]), base = hash(files);
  assert.equal(hash({ ...files, "README.md": "other" }), base); assert.equal(hash(Object.fromEntries(Object.entries(files).reverse())), base);
  for (const f of ["apps/api/src/a.ts", "package.json"]) assert.notEqual(hash({ ...files, [f]: "changed" }), base, f);
  assert.notEqual(hash({ ...files, "apps/api/src/new.ts": "" }), base);
});
test("a build replaces the old one only when it is whole, fitting and free of other files", { skip: process.platform === "win32" }, async () => {
  const here = process.cwd(), dir = await mkdtemp(join(tmpdir(), "prebuilt-"));
  const pack = async (name, extra = {}, parts = PARTS, source = "right") => {
    const from = join(dir, name); await put(join(from, "build/build.json"), JSON.stringify({ source }));
    for (const p of parts) await put(join(from, "build", p, "BUILD_ID"), "new");
    for (const [f, t] of Object.entries(extra)) await put(join(from, "build", f), t);
    assert.equal(spawnSync("tar", ["-czf", join(dir, name + ".tar.gz"), "-C", from, "build"]).status, 0);
    return join(dir, name + ".tar.gz");
  };
  try {
    const host = join(dir, "host"); await mkdir(host); process.chdir(host);
    for (const p of PARTS) await put(join(p, "old.js"), "old");
    await assert.rejects(install(await pack("other", {}, PARTS, "wrong"), "right"), /other files/);
    await assert.rejects(install(await pack("evil", { "apps/api/src/x.ts": "" }), "right"), /unexpected file/);
    await assert.rejects(install(await pack("env", { ".env": "" }), "right"), /unexpected file/);
    await assert.rejects(install(await pack("half", {}, PARTS.slice(1)), "right"), /not complete/);
    assert.ok(PARTS.every((p) => existsSync(join(p, "old.js"))), "the old build is untouched");
    await install(await pack("good"), "right");
    assert.ok(PARTS.every((p) => !existsSync(join(p, "old.js")))); assert.equal(await readFile("apps/dashboard/.next/BUILD_ID", "utf8"), "new");
    // The next start uses it again without asking GitHub, until a file changes.
    await put("apps/api/src/a.ts", "1"); const files = ["apps/api/src/a.ts"], quiet = { files, log() {} };
    stampBuild(files); assert.equal(await usePrebuilt(quiet), true); assert.equal(await usePrebuilt({ ...quiet, env: { BOM_PREBUILT: "off" } }), false);
    await put("apps/api/src/a.ts", "2"); assert.equal(await usePrebuilt(quiet), false);
    assert.equal(await usePrebuilt({ ...quiet, files: null }), false, "a hand-uploaded install always builds");
  } finally { process.chdir(here); await rm(dir, { recursive: true, force: true }); }
});
