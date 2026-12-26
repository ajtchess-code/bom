import { discordRequest } from "@bom/redis";

import { db, many, oneOrNone } from "@bom/db";
const snow = /^\d{15,22}$/;
export async function guildMembers(guildId: string) {
  const rows: any[] = [];
  let after = "0";
  for (let page = 0; page < 100; page++) {
    const r = await discordRequest(
      `https://discord.com/api/v10/guilds/${guildId}/members?limit=1000&after=${after}`,
      {
        headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!r.ok) throw new Error("discord_members_unavailable");
    const batch: any = await r.json();
    rows.push(...batch);
    if (batch.length < 1000) return rows;
    after = batch.at(-1).user.id;
  }
  throw new Error("member_list_too_large");
}
export function registerPBInvitations(app: any, { guildId, userId, pbManager }: any) {
  app.get("/v1/wosb/port-battles/:id/invitations", async (req: any, reply: any) => {
    if (!(await pbManager(req, reply))) return;
    const battle = await oneOrNone<any>("SELECT * FROM pb_battles WHERE id=$1 AND guild_id=$2", [
      req.params.id,
      guildId,
    ]);
    if (!battle) return reply.code(404).send({ error: "battle_not_found" });
    try {
      const [all, prefs, signed, invitations, devices, pushes] = await Promise.all([
        guildMembers(guildId),
        many<any>("SELECT user_id,rates FROM pb_preferred_profiles WHERE guild_id=$1", [guildId]),
        many<any>("SELECT user_id FROM pb_signups WHERE battle_id=$1", [battle.id]),
        many<any>("SELECT user_id,status,error,updated_at FROM pb_invitations WHERE battle_id=$1", [
          battle.id,
        ]),
        many("SELECT DISTINCT user_id FROM misfit_devices WHERE guild_id=$1", [guildId]),
        many("SELECT user_id,status FROM pb_push_invites WHERE battle_id=$1", [battle.id]),
      ]);
      const enabled = new Set(devices.map((x) => x.user_id)),
        push = new Map(pushes.map((x) => [x.user_id, x.status]));
      const p = new Map(prefs.map((x) => [x.user_id, x.rates])),
        s = new Set(signed.map((x) => x.user_id)),
        i = new Map(invitations.map((x) => [x.user_id, x]));
      return {
        battle,
        members: all
          .filter((x) => !x.user.bot)
          .map((x) => ({
            userId: x.user.id,
            name: x.nick ?? x.user.global_name ?? x.user.username,
            username: x.user.username,
            ships: p.get(x.user.id)?.[String(battle.rate)]?.ships ?? [],
            signedUp: s.has(x.user.id),
            pushEnabled: enabled.has(x.user.id),
            pushStatus: push.get(x.user.id) ?? null,
            invitation: i.get(x.user.id) ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    } catch {
      return reply
        .code(503)
        .send({
          error: "Cannot load server members. Check the bot Server Members intent and Discord connection.",
        });
    }
  });
  app.post("/v1/wosb/port-battles/:id/invitations", async (req: any, reply: any) => {
    if (!(await pbManager(req, reply))) return;
    const ids = req.body?.userIds;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 300 ||
      ids.some((x) => typeof x !== "string" || !snow.test(x))
    )
      return reply.code(400).send({ error: "Select between 1 and 300 members." });
    const battle = await oneOrNone<any>("SELECT * FROM pb_battles WHERE id=$1 AND guild_id=$2", [
      req.params.id,
      guildId,
    ]);
    if (!battle || battle.status !== "OPEN")
      return reply.code(409).send({ error: "Invitations require an open battle." });
    let valid: Set<string>;
    try {
      valid = new Set((await guildMembers(guildId)).filter((x) => !x.user.bot).map((x) => String(x.user.id)));
    } catch {
      return reply.code(503).send({ error: "discord_members_unavailable" });
    }
    if (ids.some((x) => !valid.has(x)))
      return reply.code(400).send({ error: "A selected member has left the server. Refresh the list." });
    const channel = req.body.channel === undefined ? "dm" : req.body.channel;
    if (!["dm", "push", "both"].includes(channel))
      return reply.code(400).send({ error: "Invalid invitation channel." });
    const result = await queueInvites(guildId, battle.id, userId(req), ids, channel);
    return { ok: true, ...result, skipped: new Set(ids).size - result.queued };
  });
}

// Both queues use the same roster snapshot. Each channel can be used once independently.
export async function queueInvites(
  guild: string,
  battle: string,
  actor: string,
  ids: string[],
  channel: "dm" | "push" | "both",
) {
  return oneOrNone(
    `WITH eligible AS (
 SELECT DISTINCT u.uid FROM jsonb_array_elements_text($4::jsonb) AS u(uid)
 JOIN pb_battles b ON b.id=$1 AND b.guild_id=$2 AND b.status='OPEN'
 WHERE NOT EXISTS (SELECT 1 FROM pb_signups WHERE battle_id=$1 AND user_id=u.uid)
 ), dm AS (
 INSERT INTO pb_invitations(id,guild_id,battle_id,user_id,requested_by)
 SELECT gen_random_uuid(),$2,$1,uid,$3 FROM eligible WHERE $5 IN ('dm','both')
 ON CONFLICT(battle_id,user_id) DO NOTHING RETURNING user_id
 ), push AS (
 INSERT INTO pb_push_invites(guild_id,battle_id,user_id,requested_by)
 SELECT $2,$1,uid,$3 FROM eligible WHERE $5 IN ('push','both')
 AND EXISTS(SELECT 1 FROM misfit_devices WHERE guild_id=$2 AND user_id=uid)
 AND EXISTS(SELECT 1 FROM pb_battles WHERE id=$1 AND starts_at>now())
 ON CONFLICT(battle_id,user_id) DO NOTHING RETURNING user_id
 ) SELECT (SELECT count(*)::int FROM dm) AS dm,(SELECT count(*)::int FROM push) AS push,
 (SELECT count(*)::int FROM (SELECT user_id FROM dm UNION SELECT user_id FROM push) recipients) AS queued`,
    [battle, guild, actor, ids, channel],
  );
}
