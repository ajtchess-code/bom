// Posts each After Action Report in the alliance channel once, then edits that same post whenever the AAR changes
// (report text, result, screenshots, or a swapped captain). Runs from the port battle sweep every few seconds.
import { AttachmentBuilder } from "discord.js";
import { db, many, oneOrNone } from "@bom/db";

const ROLE_ORDER = ["Heavy", "Combat", "Siege", "Flanker", "Barrels", "Huracan"];
const COLOR: Record<string, number> = { WIN: 0x3fa85a, LOSS: 0xc0413b, DRAW: 0xd6a83a };
const LABEL: Record<string, string> = { WIN: "Victory", LOSS: "Defeat", DRAW: "Draw" };
const text = (v: any) =>
  String(v ?? "")
    .replace(/<@!?\d+>|<@&\d+>|@everyone|@here/g, "captain")
    .replace(/[\\*_`~|]/g, "\\$&");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const ext = (mime: string) => (mime === "image/jpeg" ? "jpg" : mime.split("/")[1] || "png");

/** The post itself (Discord's newer message layout): heading, report, fleet by role, then the screenshots. */
export function aarMessage(b: any, review: any, fleet: any[], images: { name: string }[], dashboard: string) {
  const unix = Math.floor(new Date(b.starts_at).getTime() / 1000);
  const head = `## After Action Report · Battle of ${text(b.port_name)}\n**${LABEL[review.result] ?? review.result}** · ${text(b.attacker)} vs ${text(b.defender)} · ${b.team_size}v${b.team_size}${Number.isFinite(unix) ? `\n<t:${unix}:F>` : ""}`;
  const groups = new Map<string, any[]>();
  for (const s of fleet) {
    const role = s.confirmed_ship || "Not placed";
    groups.set(role, [...(groups.get(role) ?? []), s]);
  }
  const order = [...groups.keys()].sort((a, c) => {
    const ia = ROLE_ORDER.indexOf(a), ic = ROLE_ORDER.indexOf(c);
    return (ia < 0 ? 99 : ia) - (ic < 0 ? 99 : ic);
  });
  const fleetText = order
    .map((role) => `**${text(role)}** · ${groups.get(role)!.map((s) => text(s.display_name) + (s.horn_duty ? " (Horn)" : "") + (s.flare_duty ? " (Flare)" : "")).join(", ")}`)
    .join("\n");
  const sep = { type: 14, divider: true, spacing: 1 };
  const components: any[] = [{ type: 10, content: head }];
  if (String(review.notes ?? "").trim()) components.push(sep, { type: 10, content: clip(text(review.notes), 1800) });
  components.push(sep, { type: 10, content: clip(`### Fleet · ${fleet.length}\n${fleetText || "No captains recorded."}`, 1500) });
  if (images.length) components.push({ type: 12, items: images.map((i) => ({ media: { url: `attachment://${i.name}` } })) });
  const updated = Math.floor(Date.now() / 1000);
  components.push({ type: 10, content: `-# Updated <t:${updated}:R>` });
  const card: any = { type: 17, accent_color: COLOR[review.result] ?? 0xd6a83a, components };
  const rows = /^https?:\/\//.test(dashboard)
    ? [{ type: 1, components: [{ type: 2, style: 5, label: "Open AAR", url: `${dashboard}/dashboard/after-action-reports?battle=${b.id}` }] }]
    : [];
  return { components: [card, ...rows], allowedMentions: { parse: [] } };
}

/** The AAR message and its screenshot files for one battle (r: the review row joined with the battle). */
async function buildAar(r: any, dashboard: string) {
  const [fleet, imgs] = await Promise.all([
    many<any>("SELECT display_name,confirmed_ship,horn_duty,flare_duty FROM pb_signups WHERE battle_id=$1 AND (confirmed_ship IS NOT NULL OR fleet_pending) ORDER BY display_name", [r.battle_id]),
    many<any>("SELECT id,mime,bytes FROM pb_aar_images WHERE battle_id=$1 ORDER BY position,created_at LIMIT 10", [r.battle_id]),
  ]);
  const files = imgs.map((img, i) => new AttachmentBuilder(Buffer.from(img.bytes), { name: `aar-${i + 1}.${ext(img.mime)}` }));
  const body = aarMessage({ id: r.bid, port_name: r.port_name, attacker: r.attacker, defender: r.defender, starts_at: r.starts_at, team_size: r.team_size }, r, fleet, files.map((f) => ({ name: String(f.name) })), dashboard);
  return { body, files };
}

/** Officers can send an AAR to any text channel from After Action Reports. Each request posts one fresh copy there. */
export async function deliverAarSends(client: any, guildId: string) {
  if (!client.isReady()) return;
  const due = await many<any>(
    `SELECT x.id AS send_id,x.channel_id AS target,r.*,b.id AS bid,b.port_name,b.attacker,b.defender,b.starts_at,b.team_size
     FROM pb_aar_sends x JOIN pb_battle_reviews r ON r.battle_id=x.battle_id JOIN pb_battles b ON b.id=x.battle_id
     WHERE x.guild_id=$1 AND b.status<>'DELETED' AND x.sent_at IS NULL AND x.error IS NULL ORDER BY x.created_at LIMIT 5`,
    [guildId],
  );
  const dashboard = String(process.env.PUBLIC_DASHBOARD_URL ?? "").replace(/\/$/, "");
  for (const r of due) {
    try {
      const channel = await client.channels.fetch(r.target);
      if (!channel?.isTextBased?.()) throw new Error("That channel isn't a text channel.");
      const { body, files } = await buildAar(r, dashboard);
      const message = await channel.send({ ...body, files, flags: 32768 });
      await db.query("UPDATE pb_aar_sends SET sent_at=now(),message_id=$2 WHERE id=$1", [r.send_id, message.id]);
    } catch (err: any) {
      const reason = Number(err?.code) === 50013 || Number(err?.code) === 50001 ? "The bot can't post in that channel (missing permission)." : String(err?.message ?? err).slice(0, 300);
      await db.query("UPDATE pb_aar_sends SET error=$2 WHERE id=$1", [r.send_id, reason]);
      console.warn("[pb-aar] send failed", r.battle_id, reason);
    }
  }
}

export async function syncAarPosts(client: any, guildId: string) {
  if (!client.isReady()) return;
  const settings = await oneOrNone<any>("SELECT alliance_channel_id FROM pb_experience_settings WHERE guild_id=$1", [guildId]);
  const due = await many<any>(
    `SELECT r.*,b.id AS bid,b.port_name,b.attacker,b.defender,b.starts_at,b.team_size FROM pb_battle_reviews r JOIN pb_battles b ON b.id=r.battle_id
     WHERE r.guild_id=$1 AND b.status<>'DELETED' AND r.report_submitted_at IS NOT NULL AND r.aar_revision>r.aar_posted_revision ORDER BY r.updated_at LIMIT 5`,
    [guildId],
  );
  if (!due.length) return;
  if (!settings?.alliance_channel_id) {
    for (const r of due) await db.query("UPDATE pb_battle_reviews SET aar_post_error=$2 WHERE battle_id=$1", [r.battle_id, "No alliance channel is set. Choose one in Admin › Port Battles."]);
    return;
  }
  const dashboard = String(process.env.PUBLIC_DASHBOARD_URL ?? "").replace(/\/$/, "");
  for (const r of due) {
    const revision = Number(r.aar_revision);
    try {
      const { body, files } = await buildAar(r, dashboard);
      // Edit the earlier post in place when it still exists (and the channel hasn't changed); otherwise post anew.
      let message: any = null;
      if (r.aar_message_id && r.aar_channel_id === settings.alliance_channel_id) {
        const old = await client.channels.fetch(r.aar_channel_id).catch(() => null);
        message = await old?.messages?.fetch(r.aar_message_id).catch(() => null);
      }
      if (message) await message.edit({ ...body, files, attachments: [] });
      else {
        const channel = await client.channels.fetch(settings.alliance_channel_id);
        if (!channel?.isTextBased?.()) throw new Error("The alliance channel isn't a text channel.");
        message = await channel.send({ ...body, files, flags: 32768 });
      }
      await db.query(
        "UPDATE pb_battle_reviews SET aar_posted_revision=GREATEST(aar_posted_revision,$2),aar_channel_id=$3,aar_message_id=$4,aar_posted_at=now(),aar_post_error=NULL WHERE battle_id=$1",
        [r.battle_id, revision, message.channelId ?? message.channel?.id, message.id],
      );
    } catch (err: any) {
      const reason = Number(err?.code) === 50013 ? "The bot can't post in the alliance channel (missing permission)." : String(err?.message ?? err).slice(0, 300);
      // Mark this revision as tried so a broken post doesn't retry every few seconds; the next save tries again.
      await db.query("UPDATE pb_battle_reviews SET aar_posted_revision=GREATEST(aar_posted_revision,$2),aar_post_error=$3 WHERE battle_id=$1", [r.battle_id, revision, reason]);
      console.warn("[pb-aar] post failed", r.battle_id, reason);
    }
  }
}
