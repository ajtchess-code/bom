// Uses the build that GitHub made after its tests passed, so the bot does not have to build itself while it is offline.
//
// .github/workflows/tests.yml packs dist/ and .next/ for each commit on main and attaches them to the release "bot-build".
// A build belongs to one exact set of source files (sourceHash). If anything differs, such as a file edited on the host
// or a newer Next.js patch, or if nothing is ready yet, the bot builds itself as before.
//   BOM_PREBUILT=off   always build on the host
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { _internal, extractTarGz, sourceFiles } from "./repo-sync.mjs";

export const RELEASE = "bot-build";
const STAMP = ".bom-build.json", STAGING = ".prebuilt-staging";
/** What a build consists of. Nothing else is ever taken from the download. */
export const PARTS = ["packages/shared/dist", "packages/db/dist", "packages/redis/dist", "apps/api/dist", "apps/controller/dist", "apps/worker/dist", "apps/dashboard/.next"];
const inBuild = (f) => /^(apps|packages)\//.test(f) || ["package.json", "yarn.lock", "tsconfig.base.json"].includes(f);
const allowed = (f) => PARTS.some((p) => f.startsWith(p + "/")) && !f.split("/").includes("..");

/** One value for the content of every file that goes into a build. */
export function sourceHash(files, read = (f) => readFileSync(f)) {
  const all = createHash("sha256");
  for (const f of [...new Set(files)].filter((f) => inBuild(f) && !_internal.isProtected(f)).sort()) {
    let content; try { content = read(f); } catch { content = "missing"; }
    all.update(`${f}\0${createHash("sha256").update(content).digest("hex")}\n`);
  }
  return all.digest("hex");
}
const complete = () => PARTS.every((p) => existsSync(p) && statSync(p).isDirectory() && readdirSync(p).length) && existsSync("apps/dashboard/.next/BUILD_ID");
const readStamp = () => { try { return JSON.parse(readFileSync(STAMP, "utf8")); } catch { return null; } };
export const forgetBuild = () => rmSync(STAMP, { force: true });

async function download({ repo, sha, source, token, log }) {
  const headers = { "user-agent": "BOM-Bot", accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${RELEASE}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const asset = (await r.json()).assets?.find((a) => a.name === `bom-${sha}.tar.gz` && a.state === "uploaded");
  if (!asset) throw new Error("GitHub has no finished build for this commit yet");
  if (!/^sha256:[0-9a-f]{64}$/.test(asset.digest ?? "")) throw new Error("the build has no checksum");
  rmSync(STAGING, { recursive: true, force: true }); mkdirSync(STAGING, { recursive: true });
  const file = join(STAGING, "build.tar.gz"), sum = createHash("sha256");
  const d = await fetch(asset.url, { headers: { ...headers, accept: "application/octet-stream" }, signal: AbortSignal.timeout(10 * 60_000) });
  if (!d.ok || !d.body) throw new Error(`download failed (${d.status})`);
  await pipeline(Readable.fromWeb(d.body), async function* (chunks) { for await (const c of chunks) { sum.update(c); yield c; } }, createWriteStream(file));
  if (`sha256:${sum.digest("hex")}` !== asset.digest) throw new Error("the download is damaged");
  await install(file, source);
  log(`[prebuilt] using GitHub's build of ${sha.slice(0, 7)} (${Math.round(asset.size / 1e6)} MB)`);
}
/** Unpacks a build next to the old one, checks it, and only then swaps them. */
export async function install(file, source) {
  const dir = join(STAGING, "files");
  rmSync(dir, { recursive: true, force: true });
  const files = await extractTarGz(createReadStream(file).pipe(createGunzip()), dir);
  const about = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
  if (about.source !== source) throw new Error("the build was made from other files");
  const wrong = files.find((f) => f !== "build.json" && !allowed(f));
  if (wrong) throw new Error(`the build contains an unexpected file: ${wrong}`);
  if (PARTS.some((p) => !existsSync(join(dir, p)))) throw new Error("the build is not complete");
  for (const p of PARTS) { rmSync(p, { recursive: true, force: true }); mkdirSync(dirname(p), { recursive: true }); renameSync(join(dir, p), p); }
}

/** Remembers which source files the current build was made from. Call it after a successful build. */
export function stampBuild(files = sourceFiles()) {
  if (files?.length) writeFileSync(STAMP, JSON.stringify({ source: sourceHash(files), at: new Date().toISOString() }));
}
/** True when a build of exactly this source is in place: the one from last time, or GitHub's. Otherwise build here. */
export async function usePrebuilt({ sha, files = sourceFiles(), env = process.env, log = console.log }) {
  if (/^(0|off|false|no)$/i.test(env.BOM_PREBUILT ?? "on") || !files?.length) return false;
  const source = sourceHash(files);
  if (readStamp()?.source === source && complete()) { log("[prebuilt] nothing changed since the last build; using it"); return true; }
  if (!sha) return false;
  forgetBuild();
  try {
    await download({ repo: env.BOM_REPO || "ajtchess-code/bom", sha, source, token: env.GITHUB_TOKEN || env.BOM_REPO_TOKEN || "", log });
    if (!complete()) throw new Error("the build is not complete");
    stampBuild(files);
    return true;
  } catch (e) { log(`[prebuilt] building here instead: ${e.message}`); return false; }
  finally { rmSync(STAGING, { recursive: true, force: true }); }
}

// On GitHub: node scripts/prebuilt.mjs pack <file.tar.gz>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "pack") {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64e6 }).split("\0").filter(Boolean);
  if (!complete()) throw new Error("Build the bot first");
  const links = execFileSync("find", [...PARTS, "-type", "l"], { encoding: "utf8" }).trim();
  if (links) throw new Error("The build has symbolic links, which the host does not unpack:\n" + links);
  writeFileSync("build.json", JSON.stringify({ source: sourceHash(files), sha: process.env.GITHUB_SHA ?? null }));
  execFileSync("tar", ["-czf", process.argv[3], "--exclude=apps/dashboard/.next/cache", "--exclude=*.tsbuildinfo", "--transform=s,^,build/,", "build.json", ...PARTS], { stdio: "inherit" });
  rmSync("build.json");
}
