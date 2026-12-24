/** The newest published build of Misfit Replay. GitHub builds and hosts the installers. */
export type ReplayRelease = { version: string; notes: string; windows?: string; linux?: string; deb?: string; mac?: string } | null;
const source = "https://api.github.com/repos/ajtchess-code/bom/releases?per_page=30";
let cache: { at: number; value: ReplayRelease } | undefined;
export async function replayRelease(): Promise<ReplayRelease> {
  if (cache && Date.now() - cache.at < 600000) return cache.value;
  try {
    const r = await fetch(source, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw Error(String(r.status));
    const release = (await r.json()).find((x: any) => /^replay-v\d+\.\d+\.\d+$/.test(x.tag_name) && !x.draft && !x.prerelease);
    const link = (end: string) => release?.assets.find((a: any) => a.name.endsWith(end))?.browser_download_url as string | undefined;
    cache = { at: Date.now(), value: release ? { version: release.tag_name.slice(8), notes: String(release.body ?? "").slice(0, 400),
      windows: link("-setup.exe"), linux: link(".AppImage"), deb: link(".deb"), mac: link(".dmg") } : null };
  } catch {
    cache = { at: Date.now() - 540000, value: cache?.value ?? null };
  }
  return cache.value;
}
