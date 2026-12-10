import Link from "next/link";
import { redirect } from "next/navigation";
import WikiFrame from "@/components/wiki/WikiFrame";
import { WikiArticle, WikiHome, WikiNotFound } from "@/components/wiki/WikiNative";
import { internalFetch } from "@/lib/api";
import { activeRelease } from "@/lib/compendium";
import { WIKI_SITE, resolvePage } from "@/lib/wikiPages";

export const metadata = { title: "BOM Wiki" };

/** Pages that are mostly an interactive tool open in the original version straight away. */
const toolPage = (page: string) => /^tools\//.test(page) || page === "map.html";

export default async function WikiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, accessResponse, active] = await Promise.all([searchParams, internalFetch("/v1/access"), activeRelease()]);
  if (accessResponse.status === 401 || accessResponse.status === 403) redirect("/?auth=member");
  const page = await resolvePage(params);
  if (active) {
    // The interactive original, when asked for or when the page is a tool.
    if (params.view === "interactive" || (page && toolPage(page.split(/[?#]/)[0]))) return <WikiFrame page={page} />;
    if (!page || page === "index.html") {
      const r = await internalFetch("/v1/wiki/copy/home");
      if (r.ok) return <WikiHome home={await r.json()} />;
    } else {
      const r = await internalFetch(`/v1/wiki/copy/page?path=${encodeURIComponent(page.split(/[?#]/)[0])}`);
      if (r.ok) {
        const article = await r.json();
        // Port pages also show who holds the port right now, from Port Timers.
        let port = null;
        if (article.section === "Ports") {
          const key = String(article.title).replace(/^Port\s+/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          const t = await internalFetch("/v1/wosb/port-timers").then((x) => (x.ok ? x.json() : null)).catch(() => null);
          port = t?.ports?.find((p: any) => p.key === key) ?? null;
        }
        return <WikiArticle page={article} port={port} />;
      }
      if (r.status === 404) {
        // An old or mistyped link: go to the closest page, or say it isn't there.
        const words = page.split(/[?#]/)[0].replace(/\.html$/, "").replace(/[\/_-]+/g, " ");
        const found = await internalFetch(`/v1/wiki/copy/search?q=${encodeURIComponent(words)}&limit=1`).then((x) => (x.ok ? x.json() : { hits: [] })).catch(() => ({ hits: [] }));
        const hit = found.hits?.[0];
        if (hit && hit.score >= 60 && hit.path !== page) redirect(hit.href);
        return <WikiNotFound page={page} />;
      }
    }
    // Anything the native view can't show (an unusual page) still works in the original.
    return <WikiFrame page={page} />;
  }
  const access = accessResponse.ok ? await accessResponse.json() : {};
  return (
    <section className="panel wikiMissing">
      <h1>The wiki copy isn't installed yet</h1>
      <p>You can use the live WoSB Wiki in the meantime. It has the same pages and tools.</p>
      <p className="controlRow">
        <a className="goldButton" href={`${WIKI_SITE}/${page ?? ""}`} target="_blank" rel="noreferrer">
          Open wosbwiki.org
        </a>
        {access.dashboardAdmin && (
          <Link className="outlineButton" href="/dashboard/admin/wiki">
            Set up the copy
          </Link>
        )}
      </p>
    </section>
  );
}
