import { redirect } from "next/navigation";
import { findPage, guidePage } from "@/lib/wikiPages";

// Links from the old in-dashboard wiki.
const TOPICS: Record<string, string> = {
  ships: "category/ships.html", "cannons-and-weapons": "category/cannons.html", crafting: "category/recipes.html", "trade-goods": "guide/trade-goods.html",
  "ports-and-port-battles": "wiki/ports-and-port-battles.html", crew: "guide/special-crew.html", upgrades: "category/upgrades.html", guilds: "wiki/guilds-and-factions.html", "map-and-world": "map.html",
};
export default async function WikiTopicPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = TOPICS[slug] ?? guidePage(slug) ?? (await findPage(slug.replaceAll("-", " "))) ?? "category/articles.html";
  redirect(`/dashboard/wiki?page=${encodeURIComponent(page)}`);
}
