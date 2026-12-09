// The guild wiki stays a copy of the WoSB Wiki repository (scripts/wiki-sync.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncWiki } from "../wiki-sync.mjs";

function tar(files) {
  const out = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text), h = Buffer.alloc(512);
    h.write(`owner-wosbwiki-abc/${name}`, 0); h.write("0000644\0", 100); h.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("        ", 148); h.write("0", 156); h.write("ustar\0", 257); h.write("00", 263);
    h.write(h.reduce((s, b) => s + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
    out.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}
const build = (v) => ({ "index.html": `<h1>${v}</h1>`, "search.json": "[]", "site.json": "{}", "map.html": "m", "assets/site.css": "", "assets/site.js": "", "assets/hit-data.js": "", "_redirects": "/a.html /b.html 301\n", "_worker.js": "secret", "wrangler.jsonc": "{}", "admin/index.html": "admin" });

test("installs new commits, keeps the last copy, and never replaces a good wiki with a bad one", async () => {
  const root = mkdtempSync(join(tmpdir(), "wiki-sync-"));
  let sha = "a".repeat(40), files = build("one"), status = 200, downloads = 0, auth;
  const server = createServer((req, res) => {
    auth = req.headers.authorization;
    if (status !== 200) return res.writeHead(status).end("{}");
    if (req.url.includes("/commits/")) return res.end(JSON.stringify({ sha, commit: { committer: { date: "2026-11-28T00:00:00Z" } } }));
    downloads++; res.end(tar(files));
  });
  await new Promise((r) => server.listen(0, r));
  const run = (o = {}) => syncWiki({ root, env: { WOSB_WIKI_TOKEN: "tok", ...o.env }, api: `http://127.0.0.1:${server.address().port}`, log() {}, force: o.force });
  const active = () => JSON.parse(readFileSync(join(root, "data/compendium-active.json"), "utf8"));
  const page = () => readFileSync(join(active().directory, "index.html"), "utf8");
  try {
    assert.equal((await run()).state, "ok");
    assert.equal(auth, "Bearer tok");
    assert.match(page(), /one/);
    for (const f of ["_worker.js", "wrangler.jsonc", "admin"]) assert.equal(existsSync(join(active().directory, f)), false, f);
    assert.equal(existsSync(join(active().directory, "_redirects")), true);
    await run();
    assert.equal(downloads, 1, "an unchanged commit is not downloaded again");

    sha = "b".repeat(40); files = { "index.html": "half a build" };
    const bad = await run();
    assert.equal(bad.state, "error"); assert.match(bad.message, /isn't a complete wiki build/); assert.match(page(), /one/);

    for (const [i, c] of ["c", "d", "e"].entries()) { sha = c.repeat(40); files = build("v" + i); assert.equal((await run()).state, "ok"); }
    assert.match(page(), /v2/);
    assert.equal(readdirSync(join(root, "data/compendium/releases")).length, 2, "one earlier copy is kept for rollback");

    status = 404;
    const hidden = await run();
    assert.equal(hidden.state, "error"); assert.match(hidden.message, /WOSB_WIKI_TOKEN/); assert.match(page(), /v2/);
    assert.equal((await run({ env: { WOSB_WIKI_SYNC: "off" } })).state, "off");
    assert.equal(readdirSync(join(root, "data/compendium")).some((f) => f.startsWith("staging")), false);
  } finally { server.close(); rmSync(root, { recursive: true, force: true }); }
});

test("old wiki links find the right page, and the copy's serving rules hold", async () => {
  const { bestPage, cleanPage, resolvePage } = await import("../../apps/dashboard/lib/wikiPages.ts");
  const C = await import("../../apps/dashboard/lib/compendium.ts");
  const pages = [{ t: "Bellona", u: "ship/bellona.html", c: "Ships", k: "ship of the line" }, { t: "Boarding", u: "wiki/boarding.html", c: "Guides", k: "" }, { t: "Bell", u: "resource/bell.html", c: "Resources", k: "" }];
  assert.equal(bestPage(pages, "bellona"), "ship/bellona.html");
  assert.equal(bestPage(pages, "bell", "Ships"), "ship/bellona.html");
  assert.equal(bestPage(pages, "zzz"), null);
  assert.equal(await resolvePage({ tool: "crafting" }), "tools/crafting-calculator.html");
  assert.equal(await resolvePage({ guide: "new-player-port-battles" }), "guide/port-battle-rules.html");
  assert.equal(await resolvePage({ page: "ship/bellona.html#stats" }), "ship/bellona.html#stats");
  for (const bad of ["../../.env", "//evil.example/a.html", "javascript:alert(1)", "https://evil.example/a.html", 'a.html"><script>']) assert.equal(cleanPage(bad), bad === "//evil.example/a.html" ? "evil.example/a.html" : null);
  for (const f of [["_worker.js"], ["_redirects"], [".assetsignore"], ["admin", "index.html"], ["wrangler.jsonc"]]) assert.equal(C.isPrivateFile(f), true, f.join("/"));
  assert.equal(C.isPrivateFile(["ship", "bellona.html"]), false);
  assert.match(C.allowOwnFrame("if(window.top!==window.self){x()}"), /location\.origin/);
});
