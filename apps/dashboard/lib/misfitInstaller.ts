import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { compareVersions, newestRelease } from "./githubReleases";
import { misfitRelease } from "./misfitRelease";

export type Installer = { version: string; bytes: number; sha256: string; notes: Record<string, string>; data: Buffer };
let cached: Installer | undefined;
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

async function fromGithub(): Promise<Installer | null> {
  const release = await newestRelease("companion");
  if (!release || compareVersions(release.version, misfitRelease.version) <= 0) return null;
  if (cached?.version === release.version) return cached;
  const file = async (name: string, most: number) => {
    const asset = release.assets.find((a) => a.name === name);
    if (!asset?.sha256 || asset.size > most) throw Error(name);
    const r = await fetch(asset.url, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    const data = Buffer.from(await r.arrayBuffer());
    if (!r.ok || data.length !== asset.size || digest(data) !== asset.sha256) throw Error(name);
    return data;
  };
  const about = JSON.parse((await file("release.json", 20000)).toString("utf8")), data = await file("MisfitSetup.exe", 8 * 1024 * 1024);
  if (about.version !== release.version || about.sha256 !== digest(data) || typeof about.notes?.en !== "string") throw Error("release.json");
  return (cached = { version: release.version, bytes: data.length, sha256: about.sha256, notes: about.notes, data });
}
/** The newest Companion on GitHub, or the one that came with this version of the dashboard. */
export async function misfitInstaller(): Promise<Installer> {
  const newer = await fromGithub().catch(() => (cached && compareVersions(cached.version, misfitRelease.version) > 0 ? cached : null));
  if (newer) return newer;
  const data = await readFile(join(process.cwd(), "downloads", misfitRelease.file));
  if (data.length !== misfitRelease.bytes || digest(data) !== misfitRelease.sha256) throw Error("The Misfit installer failed verification.");
  return { ...misfitRelease, data };
}
