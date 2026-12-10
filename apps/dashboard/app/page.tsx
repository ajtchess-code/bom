import type { Metadata } from "next";
import { headers } from "next/headers";
import { seasonFor } from "@bom/shared";
import GuildSite from "@/components/site/GuildSite";
import LoginPage from "@/components/site/LoginPage";
import { configuredPublicHosts, requestHost } from "@/lib/publicHost";
import { publicFetch, publicSettings } from "@/lib/publicApi";
import { divisionArt } from "@/lib/siteArt";
import type { ClashData } from "@/components/site/ClashDivision";
import { getSession } from "@/lib/session";

const onMainDomain = async () => configuredPublicHosts().rootHosts.includes(requestHost(await headers()));

export async function generateMetadata(): Promise<Metadata> {
  if (!(await onMainDomain())) return { title: { absolute: "Sign in to Band of Misfits" } };
  const { rootHosts } = configuredPublicHosts();
  const title = "Band of Misfits: one crew, three games";
  const description = "A gaming guild for World of Sea Battle port battles, Clash of Clans wars and Rob Run jobs. See what we play and apply to join.";
  const base = `https://${rootHosts[0]}`;
  return {
    metadataBase: new URL(base),
    title: { absolute: title },
    description,
    alternates: { canonical: "/" },
    openGraph: { title, description, url: "/", siteName: "Band of Misfits", type: "website", images: [{ url: "/branding/site/social-card.jpg", width: 1200, height: 630, alt: "Band of Misfits" }] },
    twitter: { card: "summary_large_image" },
    // AdSense checks the main domain for this.
    ...(publicSettings().adClient ? { other: { "google-adsense-account": publicSettings().adClient } } : {}),
  };
}

/** The main domain shows the guild site; the dashboard's own host shows member sign-in. */
export default async function Home({ searchParams }: { searchParams: Promise<{ auth?: string }> }) {
  const christmas = seasonFor(new Date(), process.env.BOM_SEASON) === "christmas";
  const dash = (process.env.PUBLIC_DASHBOARD_URL ?? "").trim().replace(/\/$/, "");
  const { rootHosts } = configuredPublicHosts();
  if (await onMainDomain()) {
    const clash = (await publicFetch("/v1/clash/division")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as ClashData | null;
    return (
      <GuildSite
        christmas={christmas}
        discordUrl={publicSettings().discordUrl}
        memberUrl={dash || "/dashboard"}
        wikiUrl="/wiki"
        prepUrl="/prep"
        clash={clash}
        art={divisionArt()}
      />
    );
  }
  const [session, params] = await Promise.all([getSession(), searchParams]);
  return (
    <LoginPage christmas={christmas} signedIn={Boolean(session)} problem={String(params.auth ?? "")} siteUrl={rootHosts[0] ? `https://${rootHosts[0]}` : "/"} wikiUrl="/wiki" />
  );
}
