import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { activeRelease } from "@/lib/compendium";
import { configuredPublicHosts, requestHost } from "@/lib/publicHost";
import { WIKI_SITE } from "@/lib/wikiPages";

export const dynamic = "force-dynamic";

/** /wiki is a stable link to the wiki on every host. The main domain's own home page is the guild site. */
export default async function PublicWikiPage() {
  if (!(await activeRelease())) redirect(WIKI_SITE);
  const host = requestHost(await headers());
  const { rootHosts, publicWikiHost } = configuredPublicHosts();
  redirect(host === publicWikiHost ? "/" : rootHosts.includes(host) ? "/index.html" : "/compendium/index.html");
}
