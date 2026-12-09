// Keeps the guild wiki an exact copy of the WoSB Wiki repository.
//
// Started by scripts/novonode.mjs at launch and every few hours, and by "Sync now" in Admin → Wiki.
//   1. Ask GitHub for the newest commit of WOSB_WIKI_REPO.
//   2. If it's new, download it into a staging folder and check it is a complete wiki build.
//   3. Move it to data/compendium/releases/ and switch to it atomically. The previous copy stays for rollback.
// The wiki keeps serving the installed copy whenever GitHub can't be reached or a build looks wrong.
//
// Settings (.env or the host panel):
//   WOSB_WIKI_TOKEN=      GitHub token that can read the wiki repository (it is private). GITHUB_TOKEN is used if unset.
//   WOSB_WIKI_SYNC=off    turn it off
//   WOSB_WIKI_REPO=ajtchess-code/wosbwiki   WOSB_WIKI_REF=main   WOSB_WIKI_SYNC_HOURS=6
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractTarGz } from "./repo-sync.mjs";

const KEEP = 2;
/** Files a build must have before it can go live. */
const REQUIRED = ["index.html", "search.json", "site.json", "map.html", "assets/site.css", "assets/site.js", "assets/hit-data.js"];
/** Hosting configuration and the original site's own admin page: not part of the copy. */
const NOT_SERVED = ["_worker.js", "_routes.json", "_headers", "wrangler.jsonc", ".assetsignore", ".nojekyll", "admin"];
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const writeJson = (f, v) => { writeFileSync(f + ".tmp", JSON.stringify(v, null, 1)); renameSync(f + ".tmp", f); };

function measure(dir) {
  let files = 0, bytes = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { const c = measure(p); files += c.files; bytes += c.bytes; }
    else { files++; bytes += statSync(p).size; }
  }
  return { files, bytes };
}

/** One check. Returns the status that Admin → Wiki shows; never throws for network or content problems. */
export async function syncWiki({ root = process.cwd(), env = process.env, force = false, api = "https://api.github.com", log = (...a) => console.log("[wiki-sync]", ...a) } = {}) {
  const data = join(root, "data", "compendium"), statusFile = join(data, "wiki-sync.json"), activeFile = join(root, "data", "compendium-active.json");
  const repo = env.WOSB_WIKI_REPO || "ajtchess-code/wosbwiki", ref = env.WOSB_WIKI_REF || "main", token = (env.WOSB_WIKI_TOKEN || env.GITHUB_TOKEN || env.BOM_REPO_TOKEN || "").trim();
  mkdirSync(join(data, "releases"), { recursive: true });
  const before = readJson(statusFile) ?? {};
  const done = (state, message, extra = {}) => {
    const value = { repo, ref, sha: before.sha ?? null, commitDate: before.commitDate ?? null, syncedAt: before.syncedAt ?? null, ...extra, state, message, checkedAt: new Date().toISOString() };
    writeJson(statusFile, value);
    log(message);
    return value;
  };
  if (/^(0|off|false|no)$/i.test(env.WOSB_WIKI_SYNC ?? "on")) return done("off", "Automatic wiki sync is turned off (WOSB_WIKI_SYNC=off).");
  if (before.state === "running" && Date.now() - Date.parse(before.checkedAt) < 30 * 60_000 && !force) return before;
  const headers = { "user-agent": "BOM-Bot-wiki-sync", accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const explain = (status) => status === 401 ? "GitHub rejected the token. Create a new one and set WOSB_WIKI_TOKEN."
    : status === 404 ? `GitHub can't find ${repo}@${ref}. It is a private repository: set WOSB_WIKI_TOKEN to a token that can read it.`
    : status === 403 || status === 429 ? "GitHub is limiting requests right now. The next check will retry."
    : `GitHub answered ${status}.`;
  const staging = join(data, `staging-${process.pid}`);
  try {
    const r = await fetch(`${api}/repos/${repo}/commits/${encodeURIComponent(ref)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return done("error", explain(r.status));
    const head = await r.json();
    if (!/^[0-9a-f]{40}$/.test(head.sha ?? "")) return done("error", "GitHub did not return a commit.");
    const release = `wosbwiki-${head.sha.slice(0, 12)}`, target = join(data, "releases", release), commitDate = head.commit?.committer?.date ?? null;
    const active = readJson(activeFile);
    const installed = active?.directory && existsSync(join(active.directory, "index.html"));
    // An officer may have switched back to an older copy on purpose; only a new commit (or "Sync now") replaces it.
    if (before.sha === head.sha && installed && !(force && active.release !== release)) return done("ok", `Up to date with ${repo} ${head.sha.slice(0, 7)}.`);
    writeJson(statusFile, { ...before, repo, ref, state: "running", message: `Downloading ${head.sha.slice(0, 7)}…`, checkedAt: new Date().toISOString() });
    if (!existsSync(join(target, "index.html"))) {
      log(`downloading ${repo} ${head.sha.slice(0, 7)}`);
      const t = await fetch(`${api}/repos/${repo}/tarball/${head.sha}`, { headers, signal: AbortSignal.timeout(30 * 60_000) });
      if (!t.ok || !t.body) return done("error", explain(t.status));
      rmSync(staging, { recursive: true, force: true });
      mkdirSync(staging, { recursive: true });
      const source = Readable.fromWeb(t.body), gunzip = createGunzip();
      source.on("error", (e) => gunzip.destroy(e));
      await extractTarGz(source.pipe(gunzip), staging);
      const missing = REQUIRED.filter((f) => !existsSync(join(staging, f)));
      if (missing.length) return done("error", `Commit ${head.sha.slice(0, 7)} isn't a complete wiki build (missing ${missing.join(", ")}). Keeping the current copy.`);
      for (const f of NOT_SERVED) rmSync(join(staging, f), { recursive: true, force: true });
      rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
    }
    const { files, bytes } = measure(target), now = new Date().toISOString();
    writeJson(activeFile, { release, directory: resolve(target), activatedAt: now, files, bytes, meta: { source: "github", repo, sha: head.sha, commitDate } });
    const older = readdirSync(join(data, "releases")).filter((n) => n !== release).map((n) => ({ n, at: statSync(join(data, "releases", n)).mtimeMs })).sort((a, b) => b.at - a.at);
    const keep = new Set([active?.release, ...older.map((o) => o.n)].filter((n) => n && n !== release).slice(0, KEEP - 1));
    for (const { n } of older) if (!keep.has(n)) rmSync(join(data, "releases", n), { recursive: true, force: true });
    return done("ok", `Installed ${repo} ${head.sha.slice(0, 7)} (${files.toLocaleString("en-US")} files).`, { sha: head.sha, commitDate, syncedAt: now });
  } catch (e) {
    return done("error", `Sync failed: ${e?.cause?.code ?? e?.message ?? e}. The installed copy is unchanged.`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  try { process.chdir(root); (await import("./load-env.mjs")).loadRootEnv(); } catch {}
  const result = await syncWiki({ root, force: process.argv.includes("--force") });
  process.exitCode = result.state === "error" ? 1 : 0;
}
