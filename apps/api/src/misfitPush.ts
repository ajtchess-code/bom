import { createHash } from "node:crypto";
import webpush from "web-push";
import { db, many, oneOrNone, encryptCredential, decryptCredential } from "@bom/db";
import { invitePreview } from "@bom/shared";
import { z } from "zod";

// Never let a browser supply an arbitrary destination for an outbound request.
const endpoint = z
  .string()
  .max(1800)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.hash &&
        url.pathname.length > 1 &&
        /^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com)$/.test(
          url.hostname,
        )
      );
    } catch {
      return false;
    }
  });
const subscription = z.object({
  endpoint,
  keys: z.object({ auth: z.string().regex(/^[\w-]{22}$/), p256dh: z.string().regex(/^[\w-]{87}$/) }),
});
const hash = (url: string) => createHash("sha256").update(url).digest("hex");

async function keys(guild: string) {
  const read = () => oneOrNone("SELECT * FROM misfit_push_keys WHERE guild_id=$1", [guild]);
  let row = await read();
  if (!row) {
    const key = webpush.generateVAPIDKeys();
    await db.query("INSERT INTO misfit_push_keys VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [
      guild,
      key.publicKey,
      encryptCredential(key.privateKey),
    ]);
    row = await read();
  }
  return {
    publicKey: row.public_key,
    privateKey: decryptCredential(row.secret),
    subject: new URL(process.env.PUBLIC_DASHBOARD_URL!).origin,
  };
}

export function registerMisfitPush(app: any, guild: string, userId: (req: any) => string) {
  const path = "/v1/misfit/push";
  app.get(path, async (req: any, reply: any) => {
    if (!userId(req)) return reply.code(401).send({ error: "unauthenticated" });
    const { publicKey } = await keys(guild);
    const devices = await many("SELECT endpoint_hash FROM misfit_devices WHERE guild_id=$1 AND user_id=$2", [
      guild,
      userId(req),
    ]);
    return { publicKey, devices: devices.map((x) => x.endpoint_hash) };
  });
  app.post(path, async (req: any, reply: any) => {
    const uid = userId(req);
    if (!uid) return reply.code(401).send({ error: "unauthenticated" });
    const parsed = z
      .object({ subscription, locale: z.string().max(40), zone: z.string().max(80) })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_subscription" });
    const { subscription: sub, locale, zone } = parsed.data;
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
    } catch {
      return reply.code(400).send({ error: "invalid_timezone" });
    }
    const result = await db.query(
      `INSERT INTO misfit_devices(guild_id,user_id,endpoint_hash,subscription,locale,zone)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(endpoint_hash) DO UPDATE SET
      subscription=excluded.subscription,locale=excluded.locale,zone=excluded.zone
      WHERE misfit_devices.user_id=$2 AND misfit_devices.guild_id=$1 RETURNING endpoint_hash`,
      [guild, uid, hash(sub.endpoint), encryptCredential(JSON.stringify(sub)), locale, zone],
    );
    if (!result.rowCount) return reply.code(409).send({ error: "device_already_bound" });
    return { ok: true };
  });
  app.delete(path, async (req: any, reply: any) => {
    const uid = userId(req);
    if (!uid) return reply.code(401).send({ error: "unauthenticated" });
    const parsed = endpoint.safeParse(req.body?.endpoint);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_endpoint" });
    await db.query("DELETE FROM misfit_devices WHERE guild_id=$1 AND user_id=$2 AND endpoint_hash=$3", [
      guild,
      uid,
      hash(parsed.data),
    ]);
    return { ok: true };
  });

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await deliverBatch(guild);
    } catch {
      console.warn("[misfit] Push queue unavailable");
    } finally {
      running = false;
    }
  }, 3000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });
}

// Claim once across API replicas. Never retry an uncertain send.
export async function deliverBatch(guild: string, send = webpush.sendNotification.bind(webpush)) {
  await db.query(
    `UPDATE pb_push_invites SET status='FAILED',updated_at=now()
    WHERE guild_id=$1 AND status IN ('SENDING','QUEUED') AND created_at<now()-interval '10 minutes'`,
    [guild],
  );
  const rows = await many(
    `WITH next AS (SELECT battle_id,user_id FROM pb_push_invites
    WHERE guild_id=$1 AND status='QUEUED' ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED)
    UPDATE pb_push_invites q SET status='SENDING',updated_at=now() FROM next
    WHERE q.battle_id=next.battle_id AND q.user_id=next.user_id RETURNING q.*`,
    [guild],
  );
  if (!rows.length) return;
  const vapidDetails = await keys(guild);
  await Promise.all(
    rows.map(async (row) => {
      const args = [row.battle_id, row.user_id, guild];
      const devices = await many(
        `SELECT d.*, b.starts_at,b.port_name,b.attacker,b.defender
      FROM misfit_devices d JOIN pb_battles b ON b.guild_id=d.guild_id
      WHERE b.id=$1 AND d.user_id=$2 AND d.guild_id=$3 AND d.created_at <= (SELECT created_at FROM pb_push_invites WHERE battle_id=$1 AND user_id=$2)
      AND b.status='OPEN' AND b.starts_at>now()
      AND NOT EXISTS(SELECT 1 FROM pb_signups WHERE battle_id=$1 AND user_id=$2)`,
        args,
      );
      let accepted = 0;
      for (const device of devices) {
        try {
          const sub = subscription.parse(JSON.parse(decryptCredential(device.subscription)));
          const payload = { ...invitePreview(device, device.locale, device.zone), battle: row.battle_id };
          await send(sub, JSON.stringify(payload), {
            vapidDetails,
            timeout: 8000,
            TTL: Math.max(0, Math.min(600, Math.floor((Date.parse(device.starts_at) - Date.now()) / 1000))),
          });
          accepted++;
        } catch (e: any) {
          if ([404, 410].includes(e.statusCode))
            await db.query("DELETE FROM misfit_devices WHERE endpoint_hash=$1 AND subscription=$2", [
              device.endpoint_hash,
              device.subscription,
            ]);
        }
      }
      const status = !devices.length
        ? "SKIPPED"
        : !accepted
          ? "FAILED"
          : accepted === devices.length
            ? "ACCEPTED"
            : "PARTIAL";
      await db.query(
        "UPDATE pb_push_invites SET status=$3,updated_at=now() WHERE battle_id=$1 AND user_id=$2",
        [row.battle_id, row.user_id, status],
      );
    }),
  );
}
