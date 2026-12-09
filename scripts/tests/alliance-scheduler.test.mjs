// Allied leaders and officers schedule their own Port Battles through one Discord role.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { PGlite } from "@electric-sql/pglite";
import { allianceDashboardPath, allianceSchedulerApiAllowed, dashboardRoleScope } from "../../packages/shared/dist/index.js";

const root = new URL("../../", import.meta.url);
const ME = "123456789012345678", OTHER = "223456789012345678", ROLE = "323456789012345678", ID = "11111111-1111-4111-8111-111111111111";

test("the scheduler role alone opens the alliance dashboard, and never outranks BOM membership", () => {
  const cfg = { member_role_id: "m", alliance_role_id: "a", alliance_scheduler_role_id: "s" };
  assert.equal(dashboardRoleScope(["s"], cfg), "ALLIANCE");
  assert.equal(dashboardRoleScope(["a"], cfg), "ALLIANCE");
  assert.equal(dashboardRoleScope(["m", "s"], cfg), "MEMBER");
  assert.equal(dashboardRoleScope([], cfg), "GUEST");
  assert.equal(allianceDashboardPath("/dashboard/port-battles/alliance"), true);
  assert.equal(allianceDashboardPath("/dashboard/admin/port-battles"), false);
});

test("officer-only Port Battle actions are never open to allied schedulers", () => {
  const b = `/v1/wosb/port-battles/${ID}`;
  for (const [p, m] of [["/v1/wosb/port-battles", "POST"], [b, "PATCH"], [`${b}/cancel`, "POST"], [`${b}/targets`, "PUT"]]) assert.equal(allianceSchedulerApiAllowed(p, m), true, `${m} ${p}`);
  for (const [p, m] of [[`${b}/invitations`, "POST"], [`${b}/templates/save`, "POST"], [`${b}/coordination`, "GET"], [b, "DELETE"], ["/v1/wosb/pb-config", "PUT"], ["/v1/wosb/alliance-scheduler", "PUT"], ["/v1/wosb/port-battle-templates", "POST"], ["/v1/wosb/territory/settings", "PUT"], [`${b}x/cancel`, "POST"]]) assert.equal(allianceSchedulerApiAllowed(p, m), false, `${m} ${p}`);
});

test("schedulers create for allied guilds and manage only their own battles", async () => {
  const pg = new PGlite();
  try {
    for (const f of (await readdir(new URL("packages/db/migrations", root))).filter((f) => f.endsWith(".sql")).sort()) await pg.exec(await readFile(new URL("packages/db/migrations/" + f, root), "utf8"));
    const query = async (sql, args = []) => {
      if (!args.length && sql.includes(";")) { await pg.exec(sql); return { rows: [], rowCount: 0 }; }
      const r = await pg.query(sql, args.map((v) => (Object.prototype.toString.call(v) === "[object Date]" ? v.toISOString() : v)));
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    };
    const dbx = { encryptCredential: (v) => v, decryptCredential: (v) => v, recordDmDelivery: async () => {}, discordDmsMuted: async () => false, cancelPortBattle: async () => ({}), db: { query }, pool: { connect: async () => ({ query, release() {} }) }, many: async (...a) => (await query(...a)).rows, oneOrNone: async (...a) => (await query(...a)).rows[0] ?? null };
    const overrides = { "@bom/db": dbx, "@bom/redis": { redis: { set: async () => null }, discordRequest: fetch }, "./authz.js": { discordMemberProfile: async () => null, discordContext: async () => ({ roles: [{ id: ROLE, name: "Alliance PB Scheduler" }], textChannels: [], categories: [], voiceChannels: [] }), hasDashboardAdminAccess: async () => false, discordAccess: async () => ({ member: true }) } };
    const context = vm.createContext({ console, process, Buffer, URL, AbortSignal, fetch, setTimeout, clearTimeout, setInterval, clearInterval });
    const cache = new Map();
    const synthetic = (o) => new vm.SyntheticModule(Object.keys(o), function () { for (const [k, v] of Object.entries(o)) this.setExport(k, v); }, { context });
    const load = async (file) => {
      if (cache.has(file)) return cache.get(file);
      const mod = new vm.SourceTextModule(await readFile(file, "utf8"), { context, identifier: file, initializeImportMeta(m) { m.url = "file://" + file; } });
      cache.set(file, mod);
      await mod.link(async (spec, parent) => (overrides[spec] ? synthetic(overrides[spec]) : spec.startsWith(".") ? load(fileURLToPath(new URL(spec, "file://" + parent.identifier))) : synthetic(await import(spec))));
      return mod;
    };
    const mod = await load(fileURLToPath(new URL("apps/api/dist/wosbWorkspace.js", root)));
    await mod.evaluate();
    let access, admin = false, uid = ME;
    const app = Fastify();
    mod.namespace.registerWosbWorkspaceRoutes(app, { guildId: "guild", userId: () => uid, requireMember: async () => access, requireAdmin: async (_r, reply) => { if (!admin) reply.code(403).send({ error: "forbidden" }); return admin; } });
    const call = (method, url, payload) => app.inject({ method, url: "/v1/wosb" + url, ...(payload ? { payload } : {}) });
    const future = new Date(Date.now() + 864e5).toISOString();
    const battle = { signupGuild: "FAT", portName: "Aruba", attacker: "FAT", defender: "DED", startsAt: future };

    // Admins choose the role; only a real, specific role is accepted.
    access = { member: true, roles: [] };
    assert.equal((await call("PUT", "/alliance-scheduler", { roleId: ROLE })).statusCode, 403);
    admin = true;
    assert.equal((await call("PUT", "/alliance-scheduler", { roleId: "999999999999999999" })).statusCode, 400);
    assert.equal((await call("PUT", "/alliance-scheduler", { roleId: ROLE })).statusCode, 200);
    assert.equal((await call("GET", "/alliance-scheduler")).json().roleId, ROLE);
    // The BOM officer role is set here too, without disturbing the allied one.
    assert.equal((await call("PUT", "/alliance-scheduler", { managerRoleId: ROLE })).statusCode, 200);
    assert.deepEqual(((r) => [r.roleId, r.managerRoleId])((await call("GET", "/alliance-scheduler")).json()), [ROLE, ROLE]);
    assert.equal((await call("PUT", "/alliance-scheduler", { managerRoleId: null })).statusCode, 200);
    assert.equal((await call("GET", "/alliance-scheduler")).json().roleId, ROLE);
    assert.equal((await call("PUT", "/alliance-scheduler", {})).statusCode, 400);
    admin = false;
    await query(`UPDATE pb_discord_settings SET guild_catalog=$1::jsonb WHERE guild_id='guild'`, [JSON.stringify([{ tag: "FAT", allied: true }, { tag: "DED", allied: false }])]);

    // Alliance members without the role can look but not schedule.
    access = { member: true, allianceOnly: true, roles: ["a"], allianceScheduler: null };
    assert.equal((await call("POST", "/port-battles", battle)).statusCode, 403);

    access = { member: true, allianceOnly: true, roles: ["a", ROLE], allianceScheduler: { role: true, tags: [] } };
    assert.ok((await call("GET", "/pb-access")).json().schedulerTags.includes("FAT"));
    assert.equal((await call("GET", "/pb-access")).json().manager, false);
    for (const bad of [{ signupGuild: "BOM" }, { signupGuild: undefined }, { signupGuild: "NOTALLIED" }]) assert.equal((await call("POST", "/port-battles", { ...battle, ...bad })).statusCode, 403);
    for (const bad of [{ startsAt: "soon" }, { startsAt: "2020-01-01T00:00:00Z" }, { defender: "" }, { portName: "Atlantis" }]) assert.equal((await call("POST", "/port-battles", { ...battle, ...bad })).statusCode, 400);
    const made = await call("POST", "/port-battles", battle);
    assert.equal(made.statusCode, 200, made.body);
    const own = made.json().id;
    assert.equal((await call("POST", "/port-battles", battle)).statusCode, 409, "the same battle twice");

    assert.equal((await call("GET", "/port-battles/" + own)).json().manager, true);
    assert.equal((await call("GET", "/port-battles/" + own)).json().officer, false);
    assert.equal((await call("PATCH", "/port-battles/" + own, { defender: "UBG" })).statusCode, 200);
    assert.equal((await call("PATCH", "/port-battles/" + own, { signupGuild: "BOM" })).statusCode, 403, "can't hand the battle to BOM");
    assert.equal((await call("POST", `/port-battles/${own}/templates/save`, { name: "BOM main" })).statusCode, 403);
    assert.equal((await call("GET", `/port-battles/${own}/invitations`)).statusCode, 403);

    // Someone else's battles stay out of reach, allied or not.
    for (const [id, tag] of [[ID, "BOM"], ["22222222-2222-4222-8222-222222222222", "FAT"]]) {
      await query(`INSERT INTO pb_battles(id,guild_id,port_key,port_name,rate,team_size,signup_guild,created_by) VALUES($1,'guild','aruba','Aruba',3,10,$2,$3)`, [id, tag, OTHER]);
      assert.equal((await call("GET", "/port-battles/" + id)).json().manager, false);
      assert.equal((await call("PATCH", "/port-battles/" + id, { defender: "X" })).statusCode, 403);
      assert.equal((await call("POST", `/port-battles/${id}/cancel`, { reason: "no" })).statusCode, 403);
    }
    // Losing the role, or the guild losing allied status, ends access to earlier battles too.
    access = { ...access, allianceScheduler: null };
    assert.equal((await call("PATCH", "/port-battles/" + own, { defender: "X" })).statusCode, 403);
    // A personal grant names its guilds, and works for people who also hold the Alliance role.
    access = { ...access, allianceScheduler: { role: false, tags: ["FAT"] } };
    assert.equal((await call("PATCH", "/port-battles/" + own, { defender: "DED" })).statusCode, 200);
    await app.close();
  } finally {
    await pg.close();
  }
});
