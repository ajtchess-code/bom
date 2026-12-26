import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import Fastify from "fastify";
import { PGlite } from "@electric-sql/pglite";
import { invitePreview, pushCopy } from "@bom/shared";

process.env.DATABASE_URL = "postgres://example@localhost:1/example";
process.env.CREDENTIAL_ENCRYPTION_KEY = "test".repeat(10);
process.env.PUBLIC_DASHBOARD_URL = "https://example.org";
const { pool } = await import("@bom/db");
const { registerMisfitPush, deliverBatch } = await import("../../apps/api/dist/misfitPush.js");
const { queueInvites } = await import("../../apps/api/dist/pbInvitations.js");

test("all seven preview languages and local times", () => {
  const b = { port_name: "Aruba", starts_at: "2030-05-18T23:00:00Z", attacker: "BOM", defender: "DVS" };
  assert.equal(new Set(Object.keys(pushCopy).map((code) => invitePreview(b, code, "UTC").title)).size, 7);
  assert.notEqual(invitePreview(b, "ko-KR", "Asia/Seoul").body, invitePreview(b, "ko", "UTC").body);
});

test("Misfit opt-in, per-channel limits and delivery rechecks", async (t) => {
  const pg = new PGlite(),
    app = Fastify();
  t.after(async () => {
    await app.close();
    await pg.close();
    await pool.end();
  });
  pool.query = async (sql, args) => {
    const res = await pg.query(sql, args);
    return { ...res, rowCount: res.rows.length || res.affectedRows };
  };
  await pg.exec(`CREATE TABLE pb_battles(id uuid PRIMARY KEY,guild_id text,status text,starts_at timestamptz,port_name text,attacker text,defender text);
 CREATE TABLE pb_signups(battle_id uuid,user_id text);
 CREATE TABLE pb_invitations(id uuid,guild_id text,battle_id uuid,user_id text,requested_by text,UNIQUE(battle_id,user_id));`);
  await pg.exec(
    await readFile(new URL("../../packages/db/migrations/199_misfit_push.sql", import.meta.url), "utf8"),
  );
  const id = randomUUID();
  await pg.query("INSERT INTO pb_battles VALUES($1,'g','OPEN',now()+interval '1 hour','Aruba','BOM','DVS')", [
    id,
  ]);
  registerMisfitPush(app, "g", (r) => r.headers.uid);
  const call = (uid, method = "GET", payload) =>
    app.inject({ method, url: "/v1/misfit/push", headers: { uid }, payload });
  const key = (await call("a")).json().publicKey;
  assert.equal(key.length, 87);
  assert.equal((await call("b")).json().publicKey, key);
  const sub = (uid) => ({
    locale: "ko-KR",
    zone: "Asia/Seoul",
    subscription: {
      endpoint: "https://web.push.apple.com/" + uid,
      keys: {
        auth: randomBytes(16).toString("base64url"),
        p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
      },
    },
  });
  const bad = sub("a");
  bad.subscription.endpoint = "https://localhost/private";
  assert.equal((await call("a", "POST", bad)).statusCode, 400);
  for (const uid of ["a", "b", "c", "d", "e"]) {
    const r = await call(uid, "POST", sub(uid));
    assert.equal(r.statusCode, 200, r.body);
  }
  assert.equal((await call("b", "POST", sub("a"))).statusCode, 409);
  await call("b", "DELETE", { endpoint: sub("a").subscription.endpoint });
  assert.equal((await call("a")).json().devices.length, 1);
  const queue = (ids, channel) => queueInvites("g", id, "officer", ids, channel);
  await pg.query("INSERT INTO pb_signups VALUES($1,'e')", [id]);
  assert.deepEqual(await queue(["a", "a", "b", "c", "d", "e", "f"], "push"), { dm: 0, push: 4, queued: 4 });
  assert.deepEqual(await queue(["a", "e", "f"], "both"), { dm: 2, push: 0, queued: 2 });
  assert.equal((await queue(["a", "f"], "both")).queued, 0);
  await pg.query("INSERT INTO pb_signups VALUES($1,'b')", [id]);
  await call("c", "DELETE", { endpoint: sub("c").subscription.endpoint });
  const sent = [];
  const send = async (device, payload, options) => {
    const request = webpush.generateRequestDetails(device, payload, options);
    assert.ok(request.body.length);
    sent.push(device.endpoint.at(-1));
    if (device.endpoint.endsWith("/d")) throw { statusCode: 410 };
    assert.match(JSON.parse(payload).title, /항구전/);
  };
  await deliverBatch("g", send);
  await deliverBatch("g", send);
  assert.deepEqual(sent.sort(), ["a", "d"]);
  assert.deepEqual((await call("d")).json().devices, []);
  assert.equal(
    (await pg.query("SELECT status FROM pb_push_invites WHERE user_id='a'")).rows[0].status,
    "ACCEPTED",
  );
  await pg.exec(
    "INSERT INTO misfit_devices SELECT 'g',n::text,n::text,subscription,locale,zone,now() FROM misfit_devices CROSS JOIN generate_series(1,300) n WHERE user_id='a'",
  );
  const ids = Array.from({ length: 300 }, (_, i) => String(i + 1));
  assert.deepEqual(await queue(ids, "both"), { dm: 300, push: 300, queued: 300 });
  await pg.exec("UPDATE pb_battles SET status='CLOSED'");
  await deliverBatch("g", send);
  assert.equal(sent.length, 2);
  assert.equal(
    (await pg.query("SELECT count(*)::int AS total FROM pb_push_invites WHERE status='SKIPPED'")).rows[0]
      .total,
    22,
  );
});
