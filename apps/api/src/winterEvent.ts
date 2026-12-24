import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, many, oneOrNone } from "@bom/db";
import { redis } from "@bom/redis";
import { WINTER_DONATION_CHANNEL_ID } from "@bom/shared";
import { discordAccess, hasDashboardAdminAccess } from "./authz.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slug = (v: string) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const createDonationSchema = z.object({
  ammoType: z.enum(["HEAVY_SHOT", "SAXON_SHOT"]),
  amount: z.coerce.number().int().min(1, "Enter an amount of at least 1.").max(10_000_000, "Max 10,000,000 per deposit."),
  portName: z.string().trim().min(2, "Choose which BOM fort you deposited into.").max(80),
  note: z.string().trim().max(240).optional().default(""),
});

async function notifyBoardRefresh(guildId: string, force = false) {
  await redis
    .publish("winter-event:refresh", JSON.stringify({ guildId, force, at: Date.now() }))
    .catch(() => {});
}

export function registerWinterEventRoutes(
  app: any,
  opts: {
    guildId: string;
    requireMember: any;
    requireAdmin: any;
    userId: (req: any) => string;
    ports: ReadonlyArray<{ name: string }>;
  },
) {
  const { guildId, requireMember, requireAdmin, userId, ports } = opts;

  const portBySlug = new Map<string, string>();
  const allPorts = ports
    .map((p) => p.name)
    .sort((a, b) => a.localeCompare(b));
  for (const name of allPorts) {
    portBySlug.set(slug(name), name);
  }
  const canonicalPort = (raw: string) => portBySlug.get(slug(raw)) ?? raw.trim();

  async function bomOwnedPorts(): Promise<string[]> {
    const [timerRows, terrRows] = await Promise.all([
      many<any>(
        `SELECT port_key FROM pb_port_timers WHERE guild_id=$1 AND UPPER(TRIM(COALESCE(owner_tag,'')))='BOM'`,
        [guildId],
      ).catch(() => []),
      many<any>(
        `SELECT name, port_key FROM wosb_territories WHERE guild_id=$1 AND UPPER(TRIM(COALESCE(owner_tag,'')))='BOM'`,
        [guildId],
      ).catch(() => []),
    ]);
    const out = new Set<string>();
    for (const r of timerRows) {
      const k = String(r.port_key ?? "").trim();
      if (k) out.add(portBySlug.get(slug(k)) ?? k.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
    }
    for (const r of terrRows) {
      const label = String(r.name ?? r.port_key ?? "").trim();
      if (label) out.add(canonicalPort(label));
    }
    return [...out].sort((a, b) => a.localeCompare(b));
  }

  async function resolveDisplayName(uid: string): Promise<string> {
    const prof = await oneOrNone<any>(
      `SELECT captain_name, display_name, username FROM member_profiles WHERE guild_id=$1 AND user_id=$2`,
      [guildId, uid],
    ).catch(() => null);
    const local = String(prof?.captain_name || prof?.display_name || prof?.username || "").trim();
    if (local) return local.slice(0, 80);
    try {
      const access = await discordAccess(uid);
      return String(access.displayName || access.username || uid).slice(0, 80);
    } catch {
      return uid;
    }
  }

  app.get("/v1/winter-event/overview", async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    const uid = userId(req);
    const [isAdmin, bomPorts, totalsRow, leaderboardRows, fortRows, recentRows, boardRow] = await Promise.all([
      hasDashboardAdminAccess(uid),
      bomOwnedPorts(),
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
           COUNT(*)::int AS deposit_count,
           ARRAY_AGG(DISTINCT port_name ORDER BY port_name) AS forts,
           MAX(created_at) AS last_donated_at
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL
         GROUP BY user_id
         ORDER BY total_shot DESC, MAX(created_at) ASC`,
        [guildId],
      ),
      many<any>(
        `SELECT
           port_name,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='HEAVY_SHOT'), 0)::bigint AS heavy_shot,
           COALESCE(SUM(amount) FILTER (WHERE ammo_type='SAXON_SHOT'), 0)::bigint AS saxon_shot,
           COALESCE(SUM(amount), 0)::bigint AS total_shot,
           COUNT(*)::int AS deposit_count
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL
         GROUP BY port_name
         ORDER BY total_shot DESC, port_name ASC`,
        [guildId],
      ),
      many<any>(
        `SELECT id, user_id, display_name, ammo_type, amount::bigint AS amount, port_name, note, created_at
         FROM winter_event_donations
         WHERE guild_id=$1 AND voided_at IS NULL
         ORDER BY created_at DESC
         LIMIT 60`,
        [guildId],
      ),
      oneOrNone<any>(`SELECT channel_id, message_id, updated_at FROM winter_event_board WHERE guild_id=$1`, [guildId]).catch(() => null),
    ]);

    const leaderboard = leaderboardRows.map((r: any, i: number) => ({
      rank: i + 1,
      userId: String(r.user_id),
      displayName: String(r.display_name || r.user_id),
      heavyShot: Number(r.heavy_shot ?? 0),
      saxonShot: Number(r.saxon_shot ?? 0),
      totalShot: Number(r.total_shot ?? 0),
      depositCount: Number(r.deposit_count ?? 0),
      forts: Array.isArray(r.forts) ? r.forts.map(String) : [],
      lastDonatedAt: r.last_donated_at,
    }));

    const mine = leaderboard.find((r) => r.userId === uid);

    return {
      guildId,
      channelId: WINTER_DONATION_CHANNEL_ID,
      board: boardRow?.message_id
        ? { channelId: String(boardRow.channel_id), messageId: String(boardRow.message_id), updatedAt: boardRow.updated_at }
        : null,
      bomPorts,
      allPorts,
      totals: {
        heavyShot: Number(totalsRow?.heavy_shot ?? 0),
        saxonShot: Number(totalsRow?.saxon_shot ?? 0),
        totalShot: Number(totalsRow?.total_shot ?? 0),
        donorCount: Number(totalsRow?.donor_count ?? 0),
        depositCount: Number(totalsRow?.deposit_count ?? 0),
      },
      leaderboard: leaderboard.slice(0, 100),
      fortTotals: fortRows.map((r: any) => ({
        portName: String(r.port_name),
        heavyShot: Number(r.heavy_shot ?? 0),
        saxonShot: Number(r.saxon_shot ?? 0),
        totalShot: Number(r.total_shot ?? 0),
        depositCount: Number(r.deposit_count ?? 0),
      })),
      recentDeposits: recentRows.map((r: any) => ({
        id: String(r.id),
        userId: String(r.user_id),
        displayName: String(r.display_name || r.user_id),
        ammoType: String(r.ammo_type) as "HEAVY_SHOT" | "SAXON_SHOT",
        amount: Number(r.amount ?? 0),
        portName: String(r.port_name),
        note: String(r.note ?? ""),
        createdAt: r.created_at,
        canDelete: String(r.user_id) === uid || isAdmin,
      })),
      me: {
        userId: uid,
        isAdmin,
        heavyShot: mine?.heavyShot ?? 0,
        saxonShot: mine?.saxonShot ?? 0,
        totalShot: mine?.totalShot ?? 0,
        rank: mine?.rank ?? null,
      },
    };
  });

  app.post("/v1/winter-event/donations", async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    const uid = userId(req);
    const body = createDonationSchema.parse(req.body ?? {});
    const portName = canonicalPort(body.portName);
    const displayName = await resolveDisplayName(uid);
    const id = randomUUID();
    await db.query(
      `INSERT INTO winter_event_donations(id, guild_id, user_id, display_name, ammo_type, amount, port_name, note)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, guildId, uid, displayName, body.ammoType, body.amount, portName, body.note ?? ""],
    );
    await notifyBoardRefresh(guildId, false);
    return { ok: true, id, portName, amount: body.amount, ammoType: body.ammoType };
  });

  app.delete("/v1/winter-event/donations/:id", async (req: any, reply: any) => {
    const access = await requireMember(req, reply);
    if (!access?.member) return;
    const id = String(req.params.id ?? "");
    if (!UUID.test(id)) return reply.code(400).send({ error: "invalid_id", message: "Invalid donation ID." });
    const uid = userId(req);
    const existing = await oneOrNone<any>(
      `SELECT id, user_id FROM winter_event_donations WHERE guild_id=$1 AND id=$2 AND voided_at IS NULL`,
      [guildId, id],
    );
    if (!existing) return reply.code(404).send({ error: "not_found", message: "Donation not found." });
    const isAdmin = await hasDashboardAdminAccess(uid);
    if (String(existing.user_id) !== uid && !isAdmin) {
      return reply.code(403).send({ error: "forbidden", message: "You can only remove your own donations." });
    }
    await db.query(
      `UPDATE winter_event_donations SET voided_at=NOW(), voided_by=$3 WHERE guild_id=$1 AND id=$2 AND voided_at IS NULL`,
      [guildId, id, uid],
    );
    await notifyBoardRefresh(guildId, false);
    return { ok: true };
  });

  app.post("/v1/winter-event/admin/sync-board", async (req: any, reply: any) => {
    if (!(await requireAdmin(req, reply))) return;
    await notifyBoardRefresh(guildId, true);
    return { ok: true };
  });
}
