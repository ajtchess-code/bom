// Shared clips from Misfit Replay. The full video stays on the player's PC and is
// streamed through here on request. A short preview, a picture and the details are
// kept in data/replay, so a link still plays when that PC is off.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Redis } from "ioredis";
import { repoRoot } from "./compendium";

export type Clip = {
  id: string; owner: string; name: string; device: string; title: string; created: number;
  seconds: number; bytes: number; width: number; height: number; accent: string;
  preview: number; // bytes kept on this host, 0 until uploaded
  ready: number; // bytes of the same preview on the player's PC, 0 until made
  previewSeconds: number;
};
export const CHUNK = 3 * 1024 * 1024;
export const PREVIEW_LIMIT = 50 * 1024 * 1024;
const directory = join(repoRoot(), "data", "replay");
export const isId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9]{22}$/.test(id);
export const file = (id: string, kind: "json" | "mp4" | "jpg" | "part") => join(directory, `${id}.${kind}`);

type Job = { id: string; clip: string; kind: "video" | "preview"; start: number; length: number };
type State = {
  clips: Map<string, Clip> | null; loading?: Promise<Map<string, Clip>>;
  agents: Map<string, { seen: number; idle: ((job: Job | null) => void)[]; queue: Job[] }>;
  jobs: Map<string, { device: string; length: number; done: (body: Uint8Array | null) => void }>;
  redis?: Redis;
};
// Routes are bundled apart from each other but share one process.
const state = ((globalThis as any).__misfitReplay ??= { clips: null, agents: new Map(), jobs: new Map() }) as State;

async function clips() {
  if (state.clips) return state.clips;
  return (state.loading ??= (async () => {
    await mkdir(directory, { recursive: true });
    const found = new Map<string, Clip>();
    for (const name of await readdir(directory)) {
      if (!/^[A-Za-z0-9]{22}\.json$/.test(name)) continue;
      try {
        const clip = JSON.parse(await readFile(join(directory, name), "utf8")) as Clip;
        found.set(clip.id, clip);
      } catch {}
    }
    return (state.clips = found);
  })());
}
export const getClip = async (id: string) => (isId(id) ? ((await clips()).get(id) ?? null) : null);
export async function listClips(owner?: string) {
  return [...(await clips()).values()].filter((c) => !owner || c.owner === owner).sort((a, b) => b.created - a.created);
}
export async function putClip(clip: Clip) {
  const all = await clips();
  all.set(clip.id, clip);
  const target = file(clip.id, "json"), temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(clip));
  await rename(temporary, target);
}
export async function removeClip(id: string) {
  (await clips()).delete(id);
  await Promise.all((["json", "mp4", "jpg", "part"] as const).map((kind) => rm(file(id, kind), { force: true })));
}
/** Oldest previews go first when the space set aside for them is full. Their links keep working while the PC is on. */
export async function trimPreviews() {
  const limit = Math.max(1, Number(process.env.REPLAY_STORAGE_GB) || 10) * 1e9;
  const kept = (await listClips()).filter((c) => c.preview);
  let total = 0;
  for (const clip of kept) {
    total += clip.preview;
    if (total <= limit) continue;
    await rm(file(clip.id, "mp4"), { force: true });
    await putClip({ ...clip, preview: 0 });
  }
}

// --- devices -------------------------------------------------------------
export const db = () => (state.redis ??= new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1, commandTimeout: 3500 }));
export const prefix = () => "replay:" + process.env.DISCORD_GUILD_ID + ":";
export const hash = (key: string) => createHash("sha256").update(key).digest("hex");
/** Full members only, checked again every ten minutes. */
export async function member(id: string) {
  const cached = await db().get(prefix() + "member:" + id);
  if (cached) return cached === "1";
  const r = await fetch((process.env.INTERNAL_API_URL || "http://127.0.0.1:4100") + "/v1/access", {
    headers: { "x-internal-token": process.env.INTERNAL_API_TOKEN!, "x-discord-user-id": id },
    cache: "no-store", signal: AbortSignal.timeout(6000),
  });
  const a = r.ok ? await r.json() : {};
  const ok = Boolean(a.access && !a.guestOnly && !a.pbOnly && !a.allianceOnly);
  if (r.status < 500) await db().set(prefix() + "member:" + id, ok ? "1" : "0", "EX", 600);
  return ok;
}

// --- streaming from the player's PC ---------------------------------------
const agent = (device: string) => {
  let a = state.agents.get(device);
  if (!a) state.agents.set(device, (a = { seen: 0, idle: [], queue: [] }));
  return a;
};
export const online = (device: string) => Date.now() - (state.agents.get(device)?.seen ?? 0) < 35000;
/** The desktop app waits here for the next piece of video that somebody is watching. */
export function nextJob(device: string, signal: AbortSignal, ms = 25000) {
  const a = agent(device);
  a.seen = Date.now();
  const ready = a.queue.shift();
  if (ready) return Promise.resolve(ready as Job | null);
  return new Promise<Job | null>((resolve) => {
    const done = (job: Job | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      a.idle = a.idle.filter((x) => x !== done);
      a.seen = Date.now();
      resolve(job);
    };
    const stop = () => done(null);
    const timer = setTimeout(stop, ms);
    signal.addEventListener("abort", stop);
    a.idle.push(done);
  });
}
export function requestBytes(clip: Clip, kind: Job["kind"], start: number, length: number, signal: AbortSignal) {
  if (!online(clip.device)) return Promise.resolve(null);
  const a = agent(clip.device);
  if (a.queue.length > 40) return Promise.resolve(null);
  const id = crypto.randomUUID(), job: Job = { id, clip: clip.id, kind, start, length };
  return new Promise<Uint8Array | null>((resolve) => {
    const done = (body: Uint8Array | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      state.jobs.delete(id);
      a.queue = a.queue.filter((j) => j.id !== id);
      resolve(body);
    };
    const stop = () => done(null);
    const timer = setTimeout(stop, 20000);
    signal.addEventListener("abort", stop);
    state.jobs.set(id, { device: clip.device, length, done });
    const idle = a.idle.shift();
    if (idle) idle(job);
    else a.queue.push(job);
  });
}
export function deliver(device: string, id: string, body: Uint8Array) {
  const job = state.jobs.get(id);
  if (!job || job.device !== device || body.length > job.length) return false;
  job.done(body.length ? body : null);
  return true;
}

/** One byte range, as asked for by a video player. Undefined when the header makes no sense. */
export function range(header: string | null, size: number, chunk: number) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "bytes=0-");
  if (!m || (!m[1] && !m[2])) return;
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return;
  end = Math.min(end, start + chunk - 1);
  return { start, end };
}
export const fileSize = (path: string) => stat(path).then((s) => s.size, () => 0);
