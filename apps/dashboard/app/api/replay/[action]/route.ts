import { randomBytes } from "node:crypto";
import { appendFile, rename, rm, writeFile } from "node:fs/promises";
import { getSession } from "@/lib/session";
import { internalFetch } from "@/lib/api";
import {
  CHUNK, PREVIEW_LIMIT, announce, askForCopy, db, deliver, file, fileSize, getClip, hash, hosted, isId, listClips, member, nextJob, online,
  patchClip, prefix, putClip, removeClip, trimPreviews, uploadState, type Clip,
} from "@/lib/replay";
import { replayRelease } from "@/lib/replayRelease";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const lifetime = 90 * 86400;
const text = (value: unknown, max: number) =>
  String(value ?? "").replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, " ").trim().slice(0, max);
const number = (value: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(value) || 0)));

async function isAdmin() {
  const r = await internalFetch("/v1/access").catch(() => null);
  return Boolean(r?.ok && (await r.json()).dashboardAdmin);
}

/** The person signed in to the dashboard, for requests from the web page only. */
async function viewer(req: Request) {
  if (req.headers.get("origin") !== new URL(process.env.PUBLIC_DASHBOARD_URL!).origin) return null;
  const user = await getSession();
  return user && (await member(user.id)) ? user : null;
}

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const env = process.env;
  if (!env.REDIS_URL || !env.DISCORD_GUILD_ID || !env.INTERNAL_API_TOKEN || !env.PUBLIC_DASHBOARD_URL) return json({}, 503);
  if (Number(req.headers.get("content-length") ?? 1e9) > CHUNK + 1024) return json({}, 413);
  const p = prefix();

  // From the web page.
  if (action === "approve" || action === "forget" || action === "review") {
    const user = await viewer(req);
    if (!user) return json({ error: "Sign in as a member first." }, 403);
    const body = await req.json().catch(() => ({}));
    if (action === "review") {
      const clip = await getClip(body.id);
      if (!clip) return json({ error: "This clip was removed." }, 404);
      await askForCopy(clip.id);
      return json({ title: clip.title, video: new URL(`/replay/${clip.id}/video.mp4`, env.PUBLIC_DASHBOARD_URL).href });
    }
    if (action === "forget") {
      if (!isId(body.id)) return json({}, 400);
      const clip = await getClip(body.id);
      if (!clip || (clip.owner !== user.id && !(await isAdmin()))) return json({}, 404);
      await removeClip(clip.id);
      return json({ ok: true });
    }
    if (typeof body.code !== "string" || !/^[A-Z0-9]{8}$/.test(body.code)) return json({}, 400);
    const device = await db().getdel(p + "code:" + body.code);
    if (!device) return json({ error: "This code has expired. Choose Connect in Misfit Replay again." }, 409);
    const name = user.globalName || user.username || "Captain";
    await db().set(p + "device:" + device, JSON.stringify({ id: user.id, name: text(name, 60) }), "EX", lifetime);
    return json({ ok: true });
  }

  // From the desktop app, which proves itself with a key made on that PC.
  const key = req.headers.get("x-replay-key") ?? "";
  if (!/^[0-9a-f]{64}$/.test(key)) return json({}, 400);
  const device = hash(key);
  const linked = JSON.parse((await db().get(p + "device:" + device)) || "null") as { id: string; name: string } | null;
  if (action === "pair") {
    if (linked) {
      const uploads = (await listClips(linked.id)).filter((c) => c.device === device && (c.wanted || hosted(c)));
      return json({ connected: true, name: linked.name, uploads: await Promise.all(uploads.map(uploadState)) });
    }
    if ((await req.text()) === "check") return json({ connected: false }); // asks only whether it was approved yet
    const bucket = p + "limit:" + Math.floor(Date.now() / 60000), count = await db().incr(bucket);
    if (count === 1) await db().expire(bucket, 120);
    if (count > 60) return json({}, 429);
    const code = [...randomBytes(8)].map((n) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[n % 32]).join("");
    await db().set(p + "code:" + code, device, "EX", 600);
    return json({ connected: false, code, url: new URL("/dashboard/replay?connect=" + code, env.PUBLIC_DASHBOARD_URL).href });
  }
  if (!linked || !(await member(linked.id))) return json({ error: "Not connected" }, 401);
  await db().expire(p + "device:" + device, lifetime);

  if (action === "agent") {
    const job = await nextJob(device, req.signal);
    return job ? json(job) : new Response(null, { status: 204 });
  }
  if (action === "data") {
    const body = new Uint8Array(await req.arrayBuffer());
    return json({}, deliver(device, req.headers.get("x-replay-job") ?? "", body) ? 200 : 410);
  }
  if (action === "clip") {
    const b = await req.json().catch(() => null);
    if (!b || !isId(b.id)) return json({}, 400);
    const old = await getClip(b.id);
    if (old && old.owner !== linked.id) return json({}, 409);
    if (!old && (await listClips(linked.id)).filter((c) => c.created > Date.now() - 86400000).length >= 100)
      return json({ error: "Daily limit reached" }, 429);
    const clip: Clip = {
      id: b.id, owner: linked.id, name: linked.name, device, title: text(b.title, 100) || "World of Sea Battle",
      created: old?.created ?? Date.now(), seconds: number(b.seconds, 86400), bytes: number(b.bytes, 1e12),
      width: number(b.width, 16384) || 1920, height: number(b.height, 16384) || 1080,
      accent: /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : "#5865f2",
      wanted: old?.wanted, full: old?.full, until: old?.until, posted: old?.posted, preview: old?.preview ?? 0, ready: number(b.previewBytes, PREVIEW_LIMIT), previewSeconds: number(b.previewSeconds, 600),
    };
    await putClip(clip);
    if (clip.ready && !clip.posted && b.post === true) void announce(clip).catch(() => {});
    return json({ ok: true, url: new URL("/replay/" + clip.id, env.PUBLIC_DASHBOARD_URL).href });
  }
  const id = req.headers.get("x-replay-id") ?? "", clip = await getClip(id);
  if (action === "remove") {
    if (clip?.owner === linked.id) await removeClip(id);
    return json({ ok: true });
  }
  if (!clip || clip.owner !== linked.id) return json({}, 404);
  if (action === "upload") {
    await askForCopy(id);
    return json({ ok: true });
  }
  if (action === "thumb") {
    const body = Buffer.from(await req.arrayBuffer());
    if (body.length > 1.5e6 || body[0] !== 0xff || body[1] !== 0xd8) return json({}, 400);
    await writeFile(file(id, "jpg"), body);
    return json({ ok: true });
  }
  if (action === "preview") {
    // Small pieces, so that a proxy in front of the site never sees a large upload.
    const offset = Number(req.headers.get("x-replay-offset")), total = Number(req.headers.get("x-replay-total"));
    const body = Buffer.from(await req.arrayBuffer()), part = file(id, "part");
    if (!Number.isSafeInteger(offset) || !(total > 0 && total <= PREVIEW_LIMIT) || !body.length || offset + body.length > total) return json({}, 400);
    if (offset === 0) {
      if (body.toString("latin1", 4, 8) !== "ftyp") return json({}, 400);
      await rm(part, { force: true });
    }
    const have = await fileSize(part);
    if (have !== offset) return json({ offset: have }, 409);
    await appendFile(part, body);
    if (offset + body.length === total) {
      await rename(part, file(id, "mp4"));
      await patchClip(id, { preview: total });
      await trimPreviews();
    }
    return json({ ok: true });
  }
  return json({}, 404);
}

export async function GET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action === "release") return json(await replayRelease());
  if (action === "clip") {
    // Knowing the link is what gives access, as on the clip's own page.
    const clip = await getClip(new URL(req.url).searchParams.get("id") ?? "");
    return clip ? json({ ...(await uploadState(clip)), name: clip.name, online: online(clip.device), hours: 48 }) : json({}, 404);
  }
  if (action !== "mine") return json({}, 404);
  const user = await getSession();
  if (!user || !(await member(user.id))) return json({}, 403);
  return json((await listClips(user.id)).slice(0, 100).map((c) => ({
    id: c.id, title: c.title, created: c.created, seconds: c.seconds, bytes: c.bytes, online: online(c.device) || hosted(c) > 0, preview: c.preview > 0,
  })));
}
