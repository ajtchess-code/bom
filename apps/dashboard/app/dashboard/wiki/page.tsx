import Link from "next/link";
import { redirect } from "next/navigation";
import WikiFrame from "@/components/wiki/WikiFrame";
import { internalFetch } from "@/lib/api";
import { activeRelease } from "@/lib/compendium";
import { WIKI_SITE, resolvePage } from "@/lib/wikiPages";

export const metadata = { title: "WoSB Wiki" };

export default async function WikiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, accessResponse, active] = await Promise.all([searchParams, internalFetch("/v1/access"), activeRelease()]);
  if (accessResponse.status === 401 || accessResponse.status === 403) redirect("/?auth=member");
  const page = await resolvePage(params);
  if (active) return <WikiFrame page={page} />;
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
