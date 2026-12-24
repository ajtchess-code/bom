import { newestRelease } from "./githubReleases";
/** The newest published build of Misfit Replay. GitHub builds and hosts the installers. */
export type ReplayRelease = { version: string; notes: string; windows?: string; linux?: string; deb?: string; mac?: string } | null;
export async function replayRelease(): Promise<ReplayRelease> {
  const r = await newestRelease("replay");
  const link = (end: string) => r?.assets.find((a) => a.name.endsWith(end))?.url;
  return r && { version: r.version, notes: r.notes, windows: link("-setup.exe"), linux: link(".AppImage"), deb: link(".deb"), mac: link(".dmg") };
}
