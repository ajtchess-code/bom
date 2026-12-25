// Allied servers get one schedule message through their webhook, edited in place.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import Fastify from "fastify";

process.env.INTERNAL_API_TOKEN ??= "x".repeat(40);
process.env.DATABASE_URL ??= "postgresql://unused:unused@127.0.0.1:1/unused";
const { encryptCredential, decryptCredential } = await import("../../packages/db/dist/credentials.js");
const root = new URL("../../", import.meta.url);
const ID = "400000000000000009", TOKEN = "t".repeat(68), URL_ = `https://discord.com/api/webhooks/${ID}/${TOKEN}`;

async function setup() {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE pb_battles(id uuid PRIMARY KEY,guild_id text,port_name text,attacker text,defender text,starts_at timestamptz,rate int,team_size int,signup_guild text,status text,created_at timestamptz DEFAULT now());CREATE TABLE pb_signups(id uuid PRIMARY KEY,battle_id uuid,confirmed_ship text);`);
  await pg.exec(await readFile(new URL("packages/db/migrations/130_alliance_schedule_webhooks.sql", root), "utf8"));
  await pg.exec(await readFile(new URL("packages/db/migrations/131_alliance_webhook_identity.sql", root), "utf8"));
  const query = async (sql, a = []) => { const r = await pg.query(sql, a.map((v) => (Object.prototype.toString.call(v) === "[object Date]" ? v.toISOString() : v))); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; };
  const dbx = { db: { query }, many: async (...a) => (await query(...a)).rows, oneOrNone: async (...a) => (await query(...a)).rows[0] ?? null, encryptCredential, decryptCredential };
  const context = vm.createContext({ console, process, URL, URLSearchParams, AbortSignal, setTimeout, fetch() { throw new Error("no network in tests"); } });
  const synthetic = (o) => new vm.SyntheticModule(Object.keys(o), function () { for (const [k, v] of Object.entries(o)) this.setExport(k, v); }, { context });
  const mod = new vm.SourceTextModule(await readFile(new URL("apps/api/dist/allianceWebhooks.js", root), "utf8"), { context });
  await mod.link(async (s) => synthetic(s === "@bom/db" ? dbx : await import(s)));
  await mod.evaluate();
  return { pg, query, api: mod.namespace };
}
/** A pretend Discord channel. */
function discord() {
  const d = { calls: [], messages: new Map(), n: 0, alive: true, fail: null };
  d.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? "GET", body = init.body ? JSON.parse(init.body) : null, res = (s, b) => new Response(s === 204 ? null : JSON.stringify(b), { status: s });
    assert.equal(u.origin, "https://discord.com"); d.calls.push({ method, body, path: u.pathname, query: u.searchParams });
    if (d.fail) return res(...d.fail);
    if (!d.alive) return res(404, { code: 10015 });
    const id = u.pathname.split("/messages/")[1];
    if (method === "GET") return res(200, { name: "Schedule" });
    if (method === "POST") { const m = String(++d.n); d.messages.set(m, body); return res(200, { id: m }); }
    if (!d.messages.has(id)) return res(404, { code: 10008 });
    if (method === "DELETE") { d.messages.delete(id); return res(204); }
    d.messages.set(id, { ...d.messages.get(id), ...body }); return res(200, { id }); // an edit keeps the sender
  };
  d.count = (m) => d.calls.filter((c) => c.method === m).length;
  return d;
}

test("only real Discord webhook addresses are accepted", async () => {
  const { api, pg } = await setup();
  assert.equal(api.parseWebhookUrl(URL_).id, ID);
  assert.equal(api.parseWebhookUrl(URL_.replace("discord.com", "canary.discord.com") + "?thread_id=" + ID).threadId, ID);
  for (const bad of ["", "nope", URL_.replace("https", "http"), URL_.replace("discord.com", "discord.com.evil.example"), URL_.replace("discord.com", "evil.example"), URL_.replace("https://", "https://a@"), "https://discord.com/api/users/@me", `https://127.0.0.1/api/webhooks/${ID}/${TOKEN}`]) assert.equal(api.parseWebhookUrl(bad), null, bad);
  await pg.close();
});

/** Every text block in a Components v2 message. */
const texts = (m) => JSON.stringify(m.components).match(/"content":"(?:[^"\\]|\\.)*"/g).map((x) => JSON.parse(x.slice(10))).join("\n");
const { battleArtworkKey, battleArtworkRecords } = await import("../../packages/shared/dist/battleArtwork.js");
const artDir = await mkdtemp(join(tmpdir(), "pb-art-"));
const arubaKey = battleArtworkKey({ port_name: "Aruba" }, battleArtworkRecords({ attacker: "@everyone", defender: "DED" }, []));
await writeFile(join(artDir, `${arubaKey}.png`), "png");

test("one message is posted once, then edited only when the schedule changes", async () => {
  const { pg, query, api } = await setup(), d = discord();
  let officer = false, uid = "ally", tags = ["FAT"], allied = ["FAT", "DED"];
  let guilds = [{ tag: "FAT", name: "Plus Sized Pirates", logoUrl: "https://cdn.example/fat.png", allied: true }];
  const app = Fastify();
  const engine = api.registerAllianceWebhooks(app, { guildId: "g", requireMember: async () => ({ member: true }), userId: () => uid, isOfficer: async () => officer, allyTags: async () => tags, alliedTags: async () => allied, alliedGuilds: async () => guilds, catalogue: async () => ({ saved: [] }), artDir, dashboard: "https://bom.test", fetcher: d.fetch });
  const call = (method, url = "", payload) => app.inject({ method, url: "/v1/wosb/alliance-webhooks" + url, ...(payload ? { payload } : {}) });
  try {
    assert.equal((await call("POST", "", { tag: "DED", url: URL_ })).statusCode, 400, "only for their own guild");
    const made = await call("POST", "", { tag: "FAT", url: URL_ });
    assert.equal(made.statusCode, 200, made.body);
    assert.equal(made.json().status, "OK");
    assert.equal((await call("POST", "", { tag: "FAT", url: URL_ })).statusCode, 409);
    const stored = (await query("SELECT * FROM pb_alliance_webhooks")).rows[0];
    assert.ok(!JSON.stringify(stored).includes(TOKEN)); assert.ok(!(await call("GET")).body.includes(TOKEN));
    const firstPost = d.calls.find((c) => c.method === "POST");
    assert.equal(firstPost.body.flags, (1 << 15) | (1 << 12), "Components v2, posted without a notification");
    assert.equal(firstPost.query.get("with_components"), "true", "webhooks only send components when asked to");
    assert.equal(firstPost.body.embeds, undefined); assert.equal(firstPost.body.content, undefined);
    assert.equal(d.messages.get("1").username, "Plus Sized Pirates", "posted under the allied guild's own name");
    assert.equal(d.messages.get("1").avatar_url, "https://cdn.example/fat.png");
    assert.match(texts(d.messages.get("1")), /No port battles/);

    for (let i = 0; i < 5; i++) await engine.sync();
    assert.equal(d.count("PATCH"), 0, "nothing changed, nothing sent");
    const b = "11111111-1111-4111-8111-111111111111";
    await query(`INSERT INTO pb_battles(id,guild_id,port_name,attacker,defender,starts_at,rate,team_size,signup_guild,status) VALUES($1,'g','Aruba','@everyone','DED',now()+interval '1 day',3,10,'BOM','OPEN')`, [b]);
    await Promise.all([engine.sync(), engine.sync()]);
    assert.equal(d.count("POST"), 1); assert.equal(d.count("PATCH"), 1); assert.equal(d.messages.size, 1);
    const msg = d.messages.get("1"), all = texts(msg);
    assert.match(all, /### Aruba\n\*\*everyone\*\* vs \*\*DED\*\*/); assert.match(all, /<t:\d+:F>/); assert.deepEqual(msg.allowed_mentions, { parse: [] });
    assert.equal(d.calls.find((c) => c.method === "PATCH").query.get("with_components"), "true");
    const parts = msg.components[0].components;
    assert.equal(parts.find((p) => p.type === 12).items[0].media.url, `https://bom.test/pb-art/${arubaKey}.png`, "the battle's banner is shown");
    assert.equal(parts.find((p) => p.type === 9 && p.accessory.label === "Sign up").accessory.url, `https://bom.test/dashboard/port-battles?battle=${b}`);

    // Someone deletes the message: exactly one replacement.
    d.messages.clear(); await query("INSERT INTO pb_signups VALUES(gen_random_uuid(),$1,'Anson')", [b]);
    await engine.sync(); await engine.sync();
    assert.equal(d.count("POST"), 2); assert.equal(d.messages.size, 1);

    // Outages and rate limits keep the message and wait instead of reposting.
    for (const fail of [[500, {}], [429, { retry_after: 60 }]]) {
      await query("UPDATE pb_alliance_webhooks SET retry_at=NULL"); await query("INSERT INTO pb_signups VALUES(gen_random_uuid(),$1,NULL)", [b]);
      d.fail = fail; const before = d.calls.length; await engine.sync(); await engine.sync(); assert.equal(d.calls.length, before + 1, "backs off after " + fail[0]);
    }
    d.fail = null; await query("UPDATE pb_alliance_webhooks SET retry_at=NULL"); await engine.sync();
    assert.equal(d.count("POST"), 2); assert.equal((await call("GET")).json().connections[0].status, "OK");

    // The 10-minute check re-edits the same message even when nothing changed, and never posts a new one.
    const patches = d.count("PATCH"); await engine.sync(undefined, "refresh"); await engine.sync(undefined, "refresh");
    assert.equal(d.count("PATCH"), patches + 2); assert.equal(d.count("POST"), 2); assert.equal(d.messages.size, 1);

    // Leaving the alliance removes it; returning brings it back.
    allied = ["DED"]; await engine.sync(); assert.equal(d.messages.size, 0);
    allied = ["FAT", "DED"]; await engine.sync(); assert.equal(d.messages.size, 1);

    const id = made.json().id;
    uid = "someone-else"; assert.equal((await call("DELETE", "/" + id)).statusCode, 404); assert.deepEqual((await call("GET")).json().connections, []);
    officer = true; assert.equal((await call("GET")).json().connections.length, 1);
    d.alive = false; await query("INSERT INTO pb_signups VALUES(gen_random_uuid(),$1,NULL)", [b]); await engine.sync(); const n = d.calls.length; await engine.sync();
    await engine.sync(undefined, "refresh");
    assert.equal(d.calls.length, n, "a deleted webhook is left alone"); assert.equal((await call("GET")).json().connections[0].status, "DISCONNECTED");
    d.alive = true; assert.equal((await call("DELETE", "/" + id)).statusCode, 200); assert.equal((await query("SELECT * FROM pb_alliance_webhooks")).rows.length, 0);
    officer = false; tags = []; assert.equal((await call("GET")).statusCode, 403);
  } finally { await app.close(); await pg.close(); }
});

test("each allied server sees the schedule from its own guild, and a rename replaces the message once", async () => {
  const { pg, api } = await setup(), d = discord();
  let guilds = [{ tag: "PAL", name: "PALADINS", allied: true }];
  const app = Fastify();
  const engine = api.registerAllianceWebhooks(app, { guildId: "g", requireMember: async () => ({ member: true }), userId: () => "officer", isOfficer: async () => true, allyTags: async () => [], alliedTags: async () => ["PAL"], alliedGuilds: async () => guilds, fetcher: d.fetch });
  try {
    assert.equal((await app.inject({ method: "POST", url: "/v1/wosb/alliance-webhooks", payload: { tag: "PAL", url: URL_ } })).statusCode, 200);
    assert.equal(d.messages.get("1").username, "PALADINS"); assert.equal(d.messages.get("1").avatar_url, undefined, "no logo set");

    guilds = [{ tag: "PAL", name: "Paladins", logoUrl: "https://cdn.example/pal.png", allied: true }];
    await engine.sync(); await engine.sync(); await engine.sync(undefined, "refresh");
    assert.equal(d.count("DELETE"), 1); assert.equal(d.count("POST"), 2); assert.equal(d.messages.size, 1);
    const [msg] = [...d.messages.values()];
    assert.equal(msg.username, "Paladins"); assert.equal(msg.avatar_url, "https://cdn.example/pal.png");

    guilds = [{ tag: "PAL", name: "Discord Paladins", allied: true }];
    await engine.sync();
    assert.equal([...d.messages.values()][0].username, "PAL", "names Discord rejects fall back to the tag");
    assert.equal(d.messages.size, 1);
  } finally { await app.close(); await pg.close(); }
});

test("My Guild webhook access follows the selected role independently of PB permissions", async () => {
  const {pg,api}=await setup(),d=discord(),app=Fastify();
  let tag="FAT",admin=false;
  api.registerAllianceWebhooks(app,{
    guildId:"g",requireMember:async()=>({member:true}),userId:()=>"leader",
    isOfficer:async()=>admin,allyTags:async()=>[],alliedTags:async()=>["FAT","DED"],
    selfServiceGuild:async(g,u,id)=>id===ID&&tag?{tag}:null,
    alliedGuilds:async()=>[],catalogue:async()=>({saved:[]}),artDir,dashboard:"https://bom.test",fetcher:d.fetch
  });
  const base="/v1/alliance/self/"+ID+"/webhooks";
  const call=(method,path="",payload)=>app.inject({method,url:base+path,payload});
  try {
    assert.equal((await app.inject("/v1/wosb/alliance-webhooks")).statusCode,403);
    assert.equal((await call("POST","",{tag:"DED",url:URL_})).statusCode,400);
    const added=await call("POST","",{tag:"FAT",url:URL_});
    assert.equal(added.statusCode,200,added.body);
    const row="/"+added.json().id;
    assert.ok(!(await call("GET")).body.includes(TOKEN));
    tag="DED";admin=true;
    assert.equal((await call("GET")).json().connections.length,0);
    assert.equal((await call("POST",row+"/sync")).statusCode,404);
    assert.equal((await call("DELETE",row)).statusCode,404);
    tag=null;
    assert.equal((await call("GET")).statusCode,403);
    tag="FAT";
    assert.equal((await call("POST",row+"/sync")).statusCode,200);
    assert.equal((await call("DELETE",row)).statusCode,200);
  } finally {await app.close();await pg.close();}
});
