import { createHash } from "node:crypto";
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Client,
} from "discord.js";
import { db, many, oneOrNone, pool } from "@bom/db";
import { redis } from "@bom/redis";
import { WINTER_DONATION_CHANNEL_ID } from "@bom/shared";

export const WINTER_EVENT_CHANNEL_ID = WINTER_DONATION_CHANNEL_ID;

const safeName = (s: unknown) =>
  String(s ?? "")
    .replace(/<@!?\d+>|<@&\d+>|@everyone|@here/g, "captain")
    .replace(/[\\*_`~|]/g, "\\$&")
    .slice(0, 48);

const fmtNum = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
const medal = (rank: number) => (rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `#${rank}`);

export type WinterBoardData = {
  totals: { heavyShot: number; saxonShot: number; totalShot: number; donorCount: number; depositCount: number };
  leaderboard: Array<{
    rank: number;
    displayName: string;
    heavyShot: number;
    saxonShot: number;
    totalShot: number;
    depositCount: number;
  }>;
  fortTotals: Array<{
    portName: string;
    heavyShot: number;
    saxonShot: number;
    totalShot: number;
  }>;
  dashboardUrl?: string;
};

export function buildWinterDonationBoardPayload(data: WinterBoardData) {
  const { totals, leaderboard, fortTotals } = data;
  const base = String(data.dashboardUrl ?? "").trim().replace(/\/$/, "");
  const pageUrl = base && /^https?:\/\//.test(base) ? `${base}/dashboard/winter-event` : "";

  const lines: string[] = [];
  if (!leaderboard.length) {
    lines.push("No fort deposits logged yet. Be the first captain to donate **Heavy Shot** or **Saxon Shot** to a BOM-owned fort!");
  } else {
    for (const r of leaderboard.slice(0, 25)) {
      const split: string[] = [];
      if (r.heavyShot > 0) split.push(`${fmtNum(r.heavyShot)} Heavy`);
      if (r.saxonShot > 0) split.push(`${fmtNum(r.saxonShot)} Saxon`);
      lines.push(`${medal(r.rank)} **${safeName(r.displayName)}** — **${fmtNum(r.totalShot)}** shot (${split.join(" · ")})`);
    }
    if (leaderboard.length > 25) {
      lines.push(`\n*…and ${leaderboard.length - 25} more donors on the dashboard.*`);
    }
  }

  let desc = lines.join("\n");
  if (desc.length > 3950) desc = `${desc.slice(0, 3945)}…`;

  const fortLines = fortTotals.slice(0, 12).map((f) => {
    const parts: string[] = [];
    if (f.heavyShot > 0) parts.push(`${fmtNum(f.heavyShot)}H`);
    if (f.saxonShot > 0) parts.push(`${fmtNum(f.saxonShot)}S`);
    return `**${safeName(f.portName)}:** ${fmtNum(f.totalShot)} (${parts.join(" / ")})`;
  });

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: "Total Heavy Shot", value: `**${fmtNum(totals.heavyShot)}**`, inline: true },
    { name: "Total Saxon Shot", value: `**${fmtNum(totals.saxonShot)}**`, inline: true },
    { name: "Combined Total", value: `**${fmtNum(totals.totalShot)}** · ${totals.donorCount} donor${totals.donorCount === 1 ? "" : "s"}`, inline: true },
  ];
  if (fortLines.length) {
    let fortsValue = fortLines.join(" · ");
    if (fortsValue.length > 1000) fortsValue = `${fortsValue.slice(0, 995)}…`;
    fields.push({ name: "BOM Fort Stockpile", value: fortsValue, inline: false });
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  fields.push({ name: "Updated", value: `<t:${nowUnix}:R>`, inline: false });

  const buttons: any[] = [
    { type: 2, style: 3, label: "Log Heavy / Saxon Donation", custom_id: "winter:donate" },
  ];
  if (pageUrl) {
    buttons.push({ type: 2, style: 5, label: "Open Winter Event & Calculator", url: pageUrl });
  }

  const contentHash = createHash("sha256")
    .update(JSON.stringify({ totals, leaderboard: leaderboard.slice(0, 25), fortTotals: fortTotals.slice(0, 12), pageUrl }))
    .digest("hex");

  return {
    contentHash,
    payload: {
      embeds: [
        {
          title: "❄️ Winter Event — Fort Shot Donations Leaderboard",
          ...(pageUrl ? { url: pageUrl } : {}),
          color: 0x4cb8e8,
          description: desc,
          fields,
          footer: { text: "Band of Misfits · Deposit Heavy Shot or Saxon Shot into any BOM-owned fort" },
        },
      ],
      components: [{ type: 1, components: buttons }],
      allowedMentions: { parse: [] as never[] },
    },
  };
}

export async function syncWinterDonationBoard(client: Client, guildId: string, force = false) {
  if (!client.isReady()) return;
  const conn = await pool.connect();
  let locked = false;
  try {
    const lockRes = await conn.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [`winter-event:${guildId}`]);
    locked = Boolean(lockRes.rows?.[0]?.ok);
    if (!locked) return;

    const guild = await client.guilds.fetch(guildId).catch(() => null);
    const channel: any = guild ? await guild.channels.fetch(WINTER_EVENT_CHANNEL_ID).catch(() => null) : null;
    if (!channel?.isTextBased?.()) return;

    const [totalsRow, leaderboardRows, fortRows, saved] = await Promise.all([
      oneOrNone<any>(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='HEAVY_SHOT'), 0)::bigint AS heavy_shot,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='SAXON_SHOT'), 0)::bigint AS saxon_shot,
           COALESCE(SUM(amount), 0)::bigint AS total_shot,
           COUNT(DISTINCT user_id)::int AS donor_count,
           COUNT(*)::int AS deposit_count
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL`,
        [guildId],
      ),
      many<any>(
        `SELECT
           user_id,
           (ARRAY_AGG(display_name ORDER BY created_at DESC))[1] AS display_name,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='HEAVY_SHOT'), 0)::bigint AS heavy_shot,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='SAXON_SHOT'), 0)::bigint AS saxon_shot,
           COALESCE(SUM(amount), 0)::bigint AS total_shot,
           COUNT(*)::int AS deposit_count
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL
         GROUP BY user_id
         ORDER BY total_shot DESC, MAX(created_at) ASC
         LIMIT 100`,
        [guildId],
      ),
      many<any>(
        `SELECT
           port_name,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='HEAVY_SHOT'), 0)::bigint AS heavy_shot,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='SAXON_SHOT'), 0)::bigint AS saxon_shot,
           COALESCE(SUM(amount), 0)::bigint AS total_shot
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL
         GROUP BY port_name
         ORDER BY total_shot DESC, port_name ASC`,
        [guildId],
      ),
      oneOrNone<any>(`SELECT channel_id, message_id, content_hash FROM winter_event_board WHERE guild_id=$1`, [guildId]),
    ]);

    const dashboardUrl = String(process.env.PUBLIC_DASHBOARD_URL ?? "").trim().replace(/\/$/, "");
    const { payload, contentHash } = buildWinterDonationBoardPayload({
      totals: {
        heavyShot: Number(totalsRow?.heavy_shot ?? 0),
        saxonShot: Number(totalsRow?.saxon_shot ?? 0),
        totalShot: Number(totalsRow?.total_shot ?? 0),
        donorCount: Number(totalsRow?.donor_count ?? 0),
        depositCount: Number(totalsRow?.deposit_count ?? 0),
      },
      leaderboard: leaderboardRows.map((r: any, i: number) => ({
        rank: i + 1,
        displayName: String(r.display_name || r.user_id),
        heavyShot: Number(r.heavy_shot ?? 0),
        saxonShot: Number(r.saxon_shot ?? 0),
        totalShot: Number(r.total_shot ?? 0),
        depositCount: Number(r.deposit_count ?? 0),
      })),
      fortTotals: fortRows.map((r: any) => ({
        portName: String(r.port_name),
        heavyShot: Number(r.heavy_shot ?? 0),
        saxonShot: Number(r.saxon_shot ?? 0),
        totalShot: Number(r.total_shot ?? 0),
      })),
      dashboardUrl,
    });

    if (!force && saved?.message_id && saved.channel_id === WINTER_EVENT_CHANNEL_ID && saved.content_hash === contentHash) {
      return;
    }

    if (saved?.message_id && saved.channel_id === WINTER_EVENT_CHANNEL_ID) {
      try {
        const existing = await channel.messages.fetch(String(saved.message_id));
        await existing.edit(payload);
        await db.query(
          `UPDATE winter_event_board SET content_hash=$2, updated_at=NOW() WHERE guild_id=$1`,
          [guildId, contentHash],
        );
        return;
      } catch (err: any) {
        if (Number(err?.code) !== 10008 && Number(err?.code) !== 10003) throw err;
      }
    }

    const sent = await channel.send(payload);
    await db.query(
      `INSERT INTO winter_event_board(guild_id, channel_id, message_id, content_hash, updated_at)
       VALUES($1, $2, $3, $4, NOW())
       ON CONFLICT (guild_id) DO UPDATE SET
         channel_id=EXCLUDED.channel_id,
         message_id=EXCLUDED.message_id,
         content_hash=EXCLUDED.content_hash,
         updated_at=NOW()`,
      [guildId, WINTER_EVENT_CHANNEL_ID, sent.id, contentHash],
    );
  } catch (err: any) {
    console.warn("[winter-event] board sync delayed:", err?.message ?? err);
  } finally {
    if (locked) {
      await conn.query("SELECT pg_advisory_unlock(hashtext($1))", [`winter-event:${guildId}`]).catch(() => {});
    }
    conn.release();
  }
}

export function installWinterEvent(client: Client, guildId: string) {
  const sub = redis.duplicate();
  void sub.subscribe("winter-event:refresh").catch(() => {});
  sub.on("message", (_channel: string, raw: string) => {
    void (async () => {
      let msg: any = {};
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (String(msg?.guildId) !== guildId) return;
      if (!client.isReady()) return;
      await syncWinterDonationBoard(client, guildId, Boolean(msg.force));
    })().catch((e) => console.warn("[winter-event] refresh failed:", e?.message ?? e));
  });

  client.once("clientReady", () => {
    void syncWinterDonationBoard(client, guildId, false);
  });
  const timer = setInterval(() => {
    if (!client.isReady()) return;
    void syncWinterDonationBoard(client, guildId, false);
  }, 60_000);
  timer.unref?.();
}

export async function handleWinterEventInteraction(
  interaction: any,
  api: (path: string, userId: string, init?: RequestInit) => Promise<any>,
): Promise<boolean> {
  const cid = String(interaction?.customId ?? "");
  if (!cid.startsWith("winter:")) return false;

  if (interaction.isButton() && cid === "winter:donate") {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const overview = await api("/winter-event/overview", interaction.user.id);
      const bomPorts: string[] = Array.isArray(overview?.bomPorts) ? overview.bomPorts : [];
      const fallbackPorts: string[] = Array.isArray(overview?.allPorts) ? overview.allPorts : [];
      const optionsSource = bomPorts.length ? bomPorts : fallbackPorts;
      if (!optionsSource.length) {
        await interaction.editReply("No ports are available right now. Log your deposit on the Winter Event dashboard page.");
        return true;
      }
      const select = new StringSelectMenuBuilder()
        .setCustomId("winter:pick-fort")
        .setPlaceholder("Choose the BOM fort you deposited into")
        .addOptions(
          optionsSource.slice(0, 25).map((name) => ({
            label: name.slice(0, 100),
            value: name.slice(0, 80),
            description: bomPorts.includes(name) ? "BOM-owned fort" : "Port fort",
          })),
        );
      await interaction.editReply({
        content: "Pick the port fort where you deposited **Heavy Shot** or **Saxon Shot** (if your port isn't listed, log it on the Winter Event dashboard page).",
        components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      });
    } catch (err: any) {
      await interaction.editReply(String(err?.message ?? "Could not load BOM forts right now."));
    }
    return true;
  }

  if (interaction.isStringSelectMenu() && cid === "winter:pick-fort") {
    const portName = String(interaction.values?.[0] ?? "").trim();
    if (!portName) return false;
    const ammoInput = new TextInputBuilder()
      .setCustomId("ammo")
      .setLabel("Ammo Type (Heavy or Saxon)")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue("Saxon")
      .setMaxLength(20)
      .setPlaceholder("Type Heavy or Saxon");
    const amountInput = new TextInputBuilder()
      .setCustomId("amount")
      .setLabel("Amount Donated")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(12)
      .setPlaceholder("e.g. 8000 or 24000");
    const noteInput = new TextInputBuilder()
      .setCustomId("note")
      .setLabel("Note (optional)")
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setMaxLength(200)
      .setPlaceholder("Optional deposit note");

    const modal = new ModalBuilder()
      .setCustomId(`winter:modal:${portName.slice(0, 80)}`)
      .setTitle(`Fort Deposit — ${portName}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(ammoInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(amountInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(noteInput),
      );
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && cid.startsWith("winter:modal:")) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const portName = cid.slice("winter:modal:".length).trim();
    const rawAmmo = interaction.fields.getTextInputValue("ammo").trim().toLowerCase();
    const ammoType = rawAmmo.startsWith("h") ? "HEAVY_SHOT" : rawAmmo.startsWith("s") ? "SAXON_SHOT" : null;
    if (!ammoType) {
      await interaction.editReply("Please enter **Heavy** or **Saxon** for Ammo Type.");
      return true;
    }
    const rawAmt = interaction.fields.getTextInputValue("amount").replace(/[,\s_]/g, "");
    const amount = Number(rawAmt);
    if (!Number.isInteger(amount) || amount < 1 || amount > 10_000_000) {
      await interaction.editReply("Please enter a valid whole number amount between 1 and 10,000,000.");
      return true;
    }
    const note = interaction.fields.getTextInputValue("note").trim();
    try {
      await api("/winter-event/donations", interaction.user.id, {
        method: "POST",
        body: JSON.stringify({ ammoType, amount, portName, note }),
      });
      const label = ammoType === "HEAVY_SHOT" ? "Heavy Shot" : "Saxon Shot";
      await interaction.editReply(
        `✅ Logged **${fmtNum(amount)} ${label}** deposited at **${safeName(portName)}**! The leaderboard embed updates automatically.`,
      );
    } catch (err: any) {
      await interaction.editReply(String(err?.message ?? "Failed to log deposit."));
    }
    return true;
  }

  return false;
}
