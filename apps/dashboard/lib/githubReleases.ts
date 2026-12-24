/** Both desktop apps are published as GitHub releases of this project, each with its own tag. */
export type GithubAsset = { name: string; size: number; url: string; sha256: string };
export type GithubRelease = { version: string; notes: string; assets: GithubAsset[] };
const source = "https://api.github.com/repos/ajtchess-code/bom/releases?per_page=30";
const files = "https://github.com/ajtchess-code/bom/releases/download/";
let cache: { at: number; list: any[] } | undefined, loading: Promise<any[]> | undefined;

async function all() {
  if (cache && Date.now() - cache.at < 600000) return cache.list;
  return (loading ??= (async () => {
    try {
      const r = await fetch(source, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw Error(String(r.status));
      cache = { at: Date.now(), list: await r.json() };
    } catch {
      cache = { at: Date.now() - 540000, list: cache?.list ?? [] }; // try again in a minute
    }
    loading = undefined;
    return cache.list;
  })());
}
/** Above zero when a is the newer version. */
export const compareVersions = (a: string, b: string) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
/** The highest published version with this kind of tag, such as "replay-v1.2.3". */
export async function newestRelease(app: "replay" | "companion"): Promise<GithubRelease | null> {
  const tag = new RegExp(`^${app}-v(\\d{1,5}\\.\\d{1,5}\\.\\d{1,5})$`);
  const found = (await all()).flatMap((r) => {
    const version = !r.draft && !r.prerelease && tag.exec(r.tag_name)?.[1];
    if (!version) return [];
    const assets = (r.assets as any[]).filter((a) => String(a.browser_download_url).startsWith(files))
      .map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? "")?.[1] ?? "" }));
    return [{ version, notes: String(r.body ?? "").slice(0, 400), assets }];
  });
  return found.sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}
