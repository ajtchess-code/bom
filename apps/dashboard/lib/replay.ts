// Shared clips from Misfit Replay. The full video stays on the player's PC and is
// streamed through here on request. A short preview, a picture and the details are
// kept in data/replay, so a link still plays when that PC is off.
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Redis } from "ioredis";
import { repoRoot } from "./compendium";

export type Clip = {
  id: string; owner: string; name: string; device: string; title: string; created: number;
  seconds: number; bytes: number; width: number; height: number; accent: string;
  preview: number; // bytes kept on this host, 0 until uploaded
  ready: number; // bytes of the same preview on the player's PC, 0 until made
  previewSeconds: number;
  // A full copy for Video Review, deleted after 48 hours. The player can upload it again.
  wanted?: number; // when somebody asked for it, 0 when nobody is waiting
  full?: number; // bytes of the finished copy
  until?: number; // when it is deleted
  posted?: string; // the message in Discord
};
export const KEEP = 48 * 3600000;
export const CHUNK = 3 * 1024 * 1024;
export const PREVIEW_LIMIT = 50 * 1024 * 1024;
const directory = join(repoRoot(), "data", "replay");
export const isId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9]{22}$/.test(id);
export const file = (id: string, kind: "json" | "mp4" | "jpg" | "part" | "full" | "fullpart") => join(directory, `${id}.${kind}`);

type Job = { id: string; clip: string; kind: "video" | "preview"; start: number; length: number };
type State = {
  clips: Map<string, Clip> | null; loading?: Promise<Map<string, Clip>>;
  agents: Map<string, { seen: number; idle: ((job: Job | null) => void)[]; queue: Job[] }>;
  jobs: Map<string, { device: string; length: number; done: (body: Uint8Array | null) => void }>;
  redis?: Redis; timer?: NodeJS.Timeout; copying?: string;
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
    state.timer ??= setInterval(() => void copyNext().catch(() => {}), 5000).unref();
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
/** Changes some details of a clip that may have changed in the meantime. */
export async function patchClip(id: string, patch: Partial<Clip>) {
  const now = await getClip(id);
  if (now) await putClip({ ...now, ...patch });
  return Boolean(now);
}
const internal = (clip: Clip, path: string, method: string, body?: object) =>
  fetch((process.env.INTERNAL_API_URL || "http://127.0.0.1:4100") + path, {
    method, body: body && JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(30000),
    headers: { "x-internal-token": process.env.INTERNAL_API_TOKEN!, "x-discord-user-id": clip.owner, ...(body ? { "content-type": "application/json" } : {}) },
  });
/** Posts the link in the clip channel, once Discord can play it. */
export async function announce(clip: Clip) {
  const r = await internal(clip, "/v1/replay/posts", "POST", { id: clip.id, title: `${clip.name}: ${clip.title}`.slice(0, 100), url: new URL("/replay/" + clip.id, process.env.PUBLIC_DASHBOARD_URL).href });
  const message = r.ok ? (await r.json()).message : null;
  if (message && !(await patchClip(clip.id, { posted: message }))) await internal(clip, "/v1/replay/posts/" + message, "DELETE");
}
export async function removeClip(id: string) {
  const old = await getClip(id);
  if (old?.posted) void internal(old, "/v1/replay/posts/" + old.posted, "DELETE").catch(() => {});
  (await clips()).delete(id);
  await Promise.all((["json", "mp4", "jpg", "part", "full", "fullpart"] as const).map((kind) => rm(file(id, kind), { force: true })));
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
    await patchClip(clip.id, { preview: 0 });
  }
}

// --- full copies for Video Review --------------------------------------------
/** Finished copy that may still be used. */
export const hosted = (c: Clip) => (c.full && (c.until ?? 0) > Date.now() ? c.full : 0);
export async function uploadState(c: Clip) {
  const full = hosted(c);
  return { id: c.id, until: full ? c.until! : 0, waiting: !full && Boolean(c.wanted),
    percent: full ? 100 : c.wanted && c.bytes ? Math.floor((100 * (await fileSize(file(c.id, "fullpart")))) / c.bytes) : 0 };
}
export async function askForCopy(id: string) {
  const c = await getClip(id);
  if (c && !hosted(c) && !c.wanted) await patchClip(id, { wanted: Date.now() });
}
async function dropCopy(c: Clip) {
  await Promise.all([rm(file(c.id, "full"), { force: true }), rm(file(c.id, "fullpart"), { force: true })]);
  await patchClip(c.id, { full: 0, until: 0, wanted: 0 });
}
/** Runs every few seconds: deletes what has expired and carries on with the oldest request whose PC is on. */
export async function copyNext() {
  // Reviews that somebody asked for with the button in Discord.
  for (const id of process.env.REDIS_URL ? await db().spop(`replay:${process.env.DISCORD_GUILD_ID}:wanted`, 5).catch(() => []) : []) await askForCopy(id);
  const all = await listClips();
  for (const c of all) {
    // Requests that never finished also end after 48 hours, with whatever part had arrived.
    if ((c.full && !hosted(c)) || (c.wanted && Date.now() - c.wanted > KEEP)) await dropCopy(c);
  }
  if (state.copying) return;
  const next = all.filter((c) => c.wanted && !c.full && c.bytes && online(c.device)).sort((a, b) => a.wanted! - b.wanted!)[0];
  if (!next) return;
  state.copying = next.id;
  try {
    await copy(next);
  } finally {
    state.copying = undefined;
  }
}
async function copy(clip: Clip) {
  // Make room first: the oldest copies go before the space set aside is exceeded.
  const limit = Math.max(1, Number(process.env.REPLAY_REVIEW_GB) || 15) * 1e9;
  const kept = (await listClips()).filter((c) => c.full).sort((a, b) => b.until! - a.until!);
  let total = clip.bytes;
  for (const c of kept) if ((total += c.full!) > limit) await dropCopy(c);
  const disk = await statfs(directory);
  const part = file(clip.id, "fullpart");
  let at = await fileSize(part);
  if (clip.bytes > limit || disk.bavail * disk.bsize < clip.bytes - at + 2e9) return dropCopy(clip);
  if (at > clip.bytes) { await rm(part, { force: true }); at = 0; }
  const stop = new AbortController();
  while (at < clip.bytes) {
    const body = await requestBytes(clip, "video", at, Math.min(CHUNK, clip.bytes - at), stop.signal);
    // The PC went away: what has arrived stays, and the next round continues from there.
    if (!body || !(await getClip(clip.id))?.wanted) return;
    await appendFile(part, body);
    at += body.length;
  }
  await rename(part, file(clip.id, "full"));
  if (!(await patchClip(clip.id, { full: clip.bytes, until: Date.now() + KEEP, wanted: 0 }))) await rm(file(clip.id, "full"), { force: true });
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
