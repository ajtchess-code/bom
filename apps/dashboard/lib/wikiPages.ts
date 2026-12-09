// Finds pages in the installed WoSB Wiki copy, and turns links from the old in-dashboard wiki into them.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { activeRelease } from "./compendium";

export const WIKI_SITE = "https://wosbwiki.org";
export type WikiEntry = { t: string; u: string; c: string; k?: string };

let cache: { release: string; pages: WikiEntry[] } | null = null;
async function index(): Promise<WikiEntry[]> {
  const active = await activeRelease();
  if (!active) return [];
  if (cache?.release === active.release) return cache.pages;
  const pages = JSON.parse(await readFile(join(active.directory, "search.json"), "utf8").catch(() => "[]"));
  cache = { release: active.release, pages: Array.isArray(pages) ? pages : [] };
  return cache.pages;
}
const norm = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Best page for a name or a few words, or null. */
export function bestPage(pages: WikiEntry[], query: string, category?: string): string | null {
  const q = norm(query);
  if (!q) return null;
  const words = q.split(" ").filter((w) => w.length > 2 || /^\d+$/.test(w));
  let best: { u: string; score: number } | null = null;
  for (const p of pages) {
    if (category && p.c !== category) continue;
    const t = norm(p.t);
    const inTitle = words.filter((w) => t.includes(w)).length;
    const score =
      t === q ? 100 : t.startsWith(q) ? 80 - t.length / 100 : words.length && inTitle ? (60 * inTitle) / words.length - t.length / 100
        : words.length && words.every((w) => norm(p.k ?? "").includes(w)) ? 10 : 0;
    if (score > (best?.score ?? 0)) best = { u: p.u, score };
  }
  return best?.u ?? null;
}
export const findPage = async (query: string, category?: string) => bestPage(await index(), query, category);

const TOOL: Record<string, string> = {
  shipyard: "category/ships.html", crew: "guide/special-crew.html", trade: "wiki/trading-and-crafting.html",
  crafting: "tools/crafting-calculator.html", nodes: "category/resources.html", wind: "tools/wind-rose.html",
  volleys: "guide/cannons-compared.html", compare: "tools/compare-ships.html", chests: "tools/chest-simulator.html",
  island: "tools/island-planner.html", combat: "tools/damage-simulator.html", map: "map.html", atlas: "map.html",
  ports: "category/ports.html", guides: "category/articles.html", tools: "tools/battle-simulator.html",
  changes: "recent.html", cheatsheet: "wiki/ships-guns-and-consumables.html", "pb-checklist": "guide/port-battle-rules.html",
};
const GUIDE: [RegExp, string][] = [
  [/port-battle/, "guide/port-battle-rules.html"], [/tension|pvp|flags/, "wiki/pvp-and-reputation.html"], [/boarding/, "wiki/boarding.html"],
  [/craft|trade|trading/, "wiki/trading-and-crafting.html"], [/sail|wind/, "wiki/sailing-and-wind.html"], [/guild|faction/, "wiki/guilds-and-factions.html"],
  [/new-player|welcome/, "wiki/ships-guns-and-consumables.html"],
];
const TABLE: Record<string, string> = {
  ShipsToPlay: "category/ships.html", Cannons: "category/cannons.html", Crafting_Recipes: "category/recipes.html", Resources: "category/resources.html",
  WorldPorts: "category/ports.html", Market_Price_Limits: "guide/trade-goods.html", Crew_Special: "guide/special-crew.html", ShipUpgradesNew: "category/upgrades.html",
  GuildBonuses: "wiki/guilds-and-factions.html", Gamepedia: "category/articles.html",
};
export const guidePage = (slug: string) => GUIDE.find(([re]) => re.test(slug))?.[1] ?? null;

/** A safe path inside the wiki, or null. */
export function cleanPage(value: unknown): string | null {
  const p = String(value ?? "").replace(/^\/+/, "");
  return /^[A-Za-z0-9][A-Za-z0-9/_.-]*\.html(?:[?#][^\s"<>\\]*)?$/.test(p) && !p.includes("..") ? p : null;
}
/** The wiki page for a dashboard wiki URL, old or new. Null means the main page. */
export async function resolvePage(q: Record<string, string | string[] | undefined>): Promise<string | null> {
  const one = (k: string) => (Array.isArray(q[k]) ? (q[k] as string[])[0] : (q[k] as string | undefined)) ?? "";
  const page = cleanPage(one("page"));
  if (page) return page;
  if (one("q")) return (await findPage(one("q"))) ?? null;
  if (one("guide")) return guidePage(one("guide")) ?? "category/articles.html";
  return TOOL[one("tool")] ?? TABLE[one("table")] ?? null;
}
