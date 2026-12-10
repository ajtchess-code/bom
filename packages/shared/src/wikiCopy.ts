// The BOM wiki copy (the wosbwiki site the bot mirrors), turned into structured pages.
//
// parseWikiPage() reads one generated page and returns:
//  - the facts (title, breadcrumb, infobox, summary, headings, tables, plain text) that search and BOM Banter use, and
//  - the article body as clean HTML for the dashboard: only a safe set of tags and attributes survives, links point to
//    dashboard wiki pages, and images point to the served copy. Scripts, canvases and form controls are dropped; pages
//    that relied on them are marked `interactive` so the dashboard can offer the original version.
// searchWiki() finds pages from loosely written questions: typos, missing spaces, plurals and game shorthand.

export type WikiTable = { caption: string; section: string; head: string[]; rows: string[][] };
export type WikiPage = {
  path: string;
  section: string;
  category: string;
  title: string;
  crumbs: { label: string; path: string | null }[];
  image: string | null;
  infobox: [string, string][];
  summary: string;
  headings: { level: number; id: string; text: string }[];
  tables: WikiTable[];
  text: string;
  keywords: string;
  html: string;
  interactive: boolean;
};

// ---------------------------------------------------------------------------------------------------------------
// A small HTML reader. The wiki is generated and well formed, so a forgiving tokenizer is enough.
type Node = { tag: string; attrs: Record<string, string>; children: Node[]; parent?: Node } | { text: string; parent?: Node };
const VOID = new Set(["br", "img", "input", "hr", "meta", "link", "source", "wbr", "col", "area", "base"]);
const RAW = new Set(["script", "style", "textarea"]);
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", rsaquo: "›", lsaquo: "‹", raquo: "»", laquo: "«",
  times: "×", deg: "°", ndash: "–", mdash: "—", hellip: "…", rarr: "→", larr: "←", uarr: "↑", darr: "↓", plusmn: "±", minus: "−",
  copy: "©", reg: "®", trade: "™", bull: "•", frac12: "½", frac14: "¼", frac34: "¾", le: "≤", ge: "≥", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", ntilde: "ñ", ccedil: "ç", star: "☆",
};
export function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

export function parseHtml(html: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [] };
  let cur = root as Extract<Node, { tag: string }>;
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|(<)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined || m[6] !== undefined) {
      cur.children.push({ text: decodeEntities(m[5] ?? m[6]), parent: cur });
      continue;
    }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      // Close the nearest open element with this name; ignore stray closers.
      let n: any = cur;
      while (n && n.tag !== tag) n = n.parent;
      if (n && n.parent) cur = n.parent;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? "").matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))
      attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
    const node = { tag, attrs, children: [] as Node[], parent: cur };
    cur.children.push(node);
    if (RAW.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, re.lastIndex);
      const body = html.slice(re.lastIndex, end < 0 ? html.length : end);
      node.children.push({ text: body, parent: node });
      re.lastIndex = end < 0 ? html.length : html.indexOf(">", end) + 1;
      continue;
    }
    if (!VOID.has(tag) && !m[4]) cur = node;
  }
  return root;
}
const isEl = (n: Node): n is Extract<Node, { tag: string }> => "tag" in n;
const classes = (n: Node) => (isEl(n) ? (n.attrs.class ?? "").split(/\s+/).filter(Boolean) : []);
function find(n: Node, test: (e: Extract<Node, { tag: string }>) => boolean): Extract<Node, { tag: string }> | null {
  if (isEl(n)) {
    if (test(n)) return n;
    for (const c of n.children) {
      const f = find(c, test);
      if (f) return f;
    }
  }
  return null;
}
function findAll(n: Node, test: (e: Extract<Node, { tag: string }>) => boolean, out: Extract<Node, { tag: string }>[] = []) {
  if (isEl(n)) {
    if (test(n)) out.push(n);
    for (const c of n.children) findAll(c, test, out);
  }
  return out;
}
const SKIP_TEXT = new Set(["script", "style", "canvas", "svg", "button", "select", "option", "noscript", "template"]);
export function textOf(n: Node): string {
  if (!isEl(n)) return n.text;
  if (SKIP_TEXT.has(n.tag)) return "";
  const inner = n.children.map(textOf).join("");
  return n.tag === "br" ? "\n" : /^(p|div|li|tr|h[1-6]|table|section|figure|figcaption|ul|ol|caption)$/.test(n.tag) ? `\n${inner}\n` : n.tag === "td" || n.tag === "th" ? ` ${inner} ` : inner;
}
const clean = (s: string) => s.replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{2,}/g, "\n").trim();
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------------------------------------------
// Links and images.
/** Resolve a link found on `from` (e.g. "ship/anson.html") to a path inside the copy, or null if it leaves it. */
export function resolveWikiPath(from: string, href: string): string | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null;
  const [pathPart] = href.split(/[?#]/);
  if (!pathPart) return from;
  const base = pathPart.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of pathPart.replace(/^\//, "").split("/")) {
    if (seg === "..") base.pop();
    else if (seg && seg !== ".") base.push(seg);
  }
  const p = base.join("/");
  return p.endsWith("/") || !p ? `${p}index.html` : p;
}
export const wikiHref = (path: string, hash = "") => (path === "index.html" ? "/dashboard/wiki" : `/dashboard/wiki?page=${encodeURIComponent(path)}`) + hash;
export const wikiAsset = (path: string) => `/compendium/${path.split("/").map(encodeURIComponent).join("/")}`;

// ---------------------------------------------------------------------------------------------------------------
// The article body as safe HTML.
const KEEP = new Set(["p", "h2", "h3", "h4", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "a", "b", "strong", "i", "em", "small", "br", "img", "figure", "figcaption", "code", "span", "div", "section", "blockquote", "sup", "sub", "dl", "dt", "dd", "hr"]);
const DROP = new Set(["script", "style", "canvas", "svg", "button", "select", "option", "input", "label", "form", "noscript", "iframe", "template", "textarea", "object", "embed", "video", "audio"]);
const CLASS_OK = /^(vbar|warm|green|ticon|wikitable|sortable|tag|note|toc|cols|medal(-row|-lvl)?|entry|entries|cardl|iv|cicon|report-bar|l\d|rt|rt-[a-z]+|lg|lg-[a-z]+)$/;
function serialize(n: Node, page: string, skip: Set<Node>): string {
  if (!isEl(n)) return esc(n.text);
  if (skip.has(n) || DROP.has(n.tag)) return "";
  const inner = n.children.map((c) => serialize(c, page, skip)).join("");
  if (!KEEP.has(n.tag)) return inner;
  const out: string[] = [];
  const cls = classes(n).filter((c) => CLASS_OK.test(c));
  if (cls.length) out.push(`class="${escAttr(cls.join(" "))}"`);
  const id = n.attrs.id;
  if (id && /^[\w-]{1,80}$/.test(id) && /^(h2|h3|h4|section|table|div)$/.test(n.tag)) out.push(`id="${id}"`);
  if ((n.tag === "td" || n.tag === "th") && /^\d{1,2}$/.test(n.attrs.colspan ?? "")) out.push(`colspan="${n.attrs.colspan}"`);
  if ((n.tag === "td" || n.tag === "th") && /^\d{1,2}$/.test(n.attrs.rowspan ?? "")) out.push(`rowspan="${n.attrs.rowspan}"`);
  if (n.tag === "i" && /^width:\s*\d{1,3}(\.\d+)?%;?$/.test(n.attrs.style ?? "")) out.push(`style="${escAttr(n.attrs.style)}"`);
  if (n.tag === "a") {
    const href = n.attrs.href ?? "";
    if (href.startsWith("#")) out.push(`href="${escAttr(href)}"`);
    else if (/^https?:\/\//i.test(href)) out.push(`href="${escAttr(href)}" target="_blank" rel="noreferrer"`);
    else {
      const target = resolveWikiPath(page, href);
      if (!target) return inner;
      const hash = href.includes("#") ? "#" + href.split("#")[1].replace(/[^\w-]/g, "") : "";
      out.push(`href="${escAttr(target.endsWith(".html") ? wikiHref(target, hash) : wikiAsset(target))}"`);
    }
  }
  if (n.tag === "img") {
    const src = resolveWikiPath(page, n.attrs.src ?? "");
    if (!src) return "";
    out.push(`src="${escAttr(wikiAsset(src))}"`, `alt="${escAttr(n.attrs.alt ?? "")}"`, 'loading="lazy"');
    for (const k of ["width", "height"]) if (/^\d{1,4}$/.test(n.attrs[k] ?? "")) out.push(`${k}="${n.attrs[k]}"`);
    return `<img ${out.join(" ")}>`;
  }
  if (n.tag === "br" || n.tag === "hr") return `<${n.tag}>`;
  return `<${n.tag}${out.length ? " " + out.join(" ") : ""}>${inner}</${n.tag}>`;
}

const SECTION_NAMES: Record<string, string> = {
  ship: "Ships", cannon: "Cannons", ammo: "Ammunition", port: "Ports", resource: "Resources", guide: "Guides",
  wiki: "Articles", tools: "Tools", category: "Categories", mission: "Missions", pack: "Packs",
};

export function parseWikiPage(path: string, html: string, category = ""): WikiPage | null {
  const doc = parseHtml(html);
  const main = find(doc, (e) => e.tag === "main") ?? find(doc, (e) => e.tag === "body");
  if (!main) return null;
  const h1 = find(main, (e) => e.tag === "h1");
  const titleTag = find(doc, (e) => e.tag === "title");
  const title = oneLine(h1 ? textOf(h1) : titleTag ? textOf(titleTag).split(/[|–—-]\s/)[0] : path);
  const crumbsEl = find(main, (e) => classes(e).includes("crumbs"));
  const crumbs = crumbsEl
    ? crumbsEl.children.filter(isEl).filter((e) => e.tag === "a").map((a) => ({ label: oneLine(textOf(a)), path: resolveWikiPath(path, a.attrs.href ?? "") }))
    : [];
  const infoEl = find(main, (e) => e.tag === "table" && classes(e).includes("infobox"));
  const infobox: [string, string][] = [];
  let image: string | null = null;
  if (infoEl) {
    for (const tr of findAll(infoEl, (e) => e.tag === "tr")) {
      const th = tr.children.find((c) => isEl(c) && c.tag === "th"), td = tr.children.find((c) => isEl(c) && c.tag === "td");
      if (th && td) infobox.push([oneLine(textOf(th)), oneLine(textOf(td))]);
      else if (td && !image) {
        const img = find(td, (e) => e.tag === "img");
        if (img) image = resolveWikiPath(path, img.attrs.src ?? "");
      }
    }
  }
  const skip = new Set<Node>([...(h1 ? [h1] : []), ...(crumbsEl ? [crumbsEl] : []), ...(infoEl ? [infoEl] : [])]);
  const firstP = findAll(main, (e) => e.tag === "p").find((p) => !skip.has(p) && oneLine(textOf(p)).length > 20);
  // Every heading gets an id, so the dashboard can list and link to sections.
  const used = new Set<string>();
  for (const h of findAll(main, (e) => /^h[2-4]$/.test(e.tag))) {
    let id = h.attrs.id && /^[\w-]{1,80}$/.test(h.attrs.id) ? h.attrs.id : normalizeQuery(textOf(h)).replace(/ /g, "-").slice(0, 60) || "section";
    let n = 2;
    while (used.has(id)) id = `${id.replace(/-\d+$/, "")}-${n++}`;
    used.add(id);
    h.attrs.id = id;
  }
  const headings = findAll(main, (e) => /^h[2-4]$/.test(e.tag)).map((h) => ({ level: Number(h.tag[1]), id: h.attrs.id && /^[\w-]{1,80}$/.test(h.attrs.id) ? h.attrs.id : "", text: oneLine(textOf(h)) }));
  // Tables for answering questions, each tagged with the heading it sits under.
  const tables: WikiTable[] = [];
  let section = "";
  const walk = (n: Node) => {
    if (!isEl(n) || skip.has(n) || DROP.has(n.tag)) return;
    if (/^h[2-4]$/.test(n.tag)) section = oneLine(textOf(n));
    if (n.tag === "table") {
      const cap = n.children.find((c) => isEl(c) && c.tag === "caption");
      const rows = findAll(n, (e) => e.tag === "tr").map((tr) => tr.children.filter(isEl).filter((c) => c.tag === "td" || c.tag === "th").map((c) => oneLine(textOf(c))));
      const headRow = findAll(n, (e) => e.tag === "tr")[0];
      const isHead = headRow && headRow.children.filter(isEl).every((c) => c.tag === "th") && rows.length > 1;
      if (rows.length && tables.length < 60) tables.push({ caption: cap ? oneLine(textOf(cap)) : "", section, head: isHead ? rows[0] : [], rows: (isHead ? rows.slice(1) : rows).slice(0, 400) });
      return;
    }
    n.children.forEach(walk);
  };
  main.children.forEach(walk);
  const top = path.includes("/") ? path.split("/")[0] : "";
  const interactive =
    top === "tools" || path === "map.html" || Boolean(find(main, (e) => e.tag === "canvas" || e.tag === "svg" || e.tag === "select" || (e.tag === "script" && !(e.attrs.type ?? "").includes("json"))));
  const body = serialize(main, path, skip).replace(/<(p|div|span|section)>\s*<\/\1>/g, "");
  return {
    path,
    section: SECTION_NAMES[top] ?? (top ? top[0].toUpperCase() + top.slice(1) : "General"),
    category,
    title,
    crumbs,
    image,
    infobox,
    summary: firstP ? oneLine(textOf(firstP)).slice(0, 600) : "",
    headings,
    tables,
    text: clean(textOf(main)).slice(0, 30000),
    keywords: "",
    html: body,
    interactive,
  };
}

/** Pages that are site furniture rather than wiki content. */
export function isWikiContentPath(path: string) {
  return /\.html$/.test(path) && !/^(admin\/|404\.html|cookies\.html|privacy\.html|terms\.html|disclaimer\.html|about\.html|sitemap\.html)/.test(path);
}

// ---------------------------------------------------------------------------------------------------------------
// Search that tolerates how people actually type.
export const normalizeQuery = (s: string) =>
  String(s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’´`]/g, "")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const STOP = new Set(
  "a an and are about at be best can wat wut wot r ya yall pls plz ppl tho abt gimme wanna gonna lemme hw whats wats sup ok okay just like really actually guys someone anyone know knows can could could do does for from get give go good got have how i im in info is it its me my need of on or please show so tell that the their there this to u ur use used using want was what whats when where which who why will with would you your hey yo bro bot banter wiki lookup find know any some much many".split(" "),
);
/** Shorthand and slang players use, mapped to the words the wiki uses. */
const SYNONYMS: Record<string, string[]> = {
  hp: ["hull", "hp"], health: ["hull", "hp"], dura: ["durability"], durab: ["durability"], dmg: ["damage"], dps: ["damage"],
  carro: ["carronade"], carros: ["carronade"], carronades: ["carronade"], mortars: ["mortar"], culverins: ["culverin"], culv: ["culverin"],
  pdr: ["pdr"], pounder: ["pdr"], pounders: ["pdr"], lb: ["pdr"], lbs: ["pdr"], cal: ["caliber"], arm: ["armor"], armour: ["armor"],
  spd: ["speed"], fast: ["speed"], fastest: ["speed"], turn: ["mobility", "turn"], turning: ["mobility", "turn"], maneuverability: ["mobility"],
  manoeuvrability: ["mobility"], cargo: ["cargo"], hold: ["cargo"], capacity: ["cargo"], sailors: ["crew"], men: ["crew"], br: ["rank"],
  tier: ["rank", "tier"], rate: ["rank"], lvl: ["rank"], level: ["rank"], pb: ["port", "battle"], pbs: ["port", "battle"], pvp: ["pvp"],
  rep: ["reputation"], ammo: ["ammunition", "ammo"], shot: ["ammunition"], balls: ["ammunition"], guns: ["cannon"], gun: ["cannon"],
  cannons: ["cannon"], boat: ["ship"], boats: ["ship"], ships: ["ship"], vessel: ["ship"], craft: ["crafting", "recipe"], recipe: ["recipe", "crafting"],
  mats: ["resource", "materials"], materials: ["resource", "materials"], res: ["resource"], price: ["price", "cost"], cost: ["cost", "price"],
  reload: ["reload"], range: ["range"], skills: ["skill"], perks: ["skill"], upgrades: ["upgrade"], mods: ["upgrade"],
};
const stem = (w: string) => (/(ch|sh|x|z|ss)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? w.slice(0, -1) : w);
/** Words of a question that matter, with shorthand expanded and plurals folded. */
export function queryTerms(q: string) {
  const words = normalizeQuery(q).split(" ").filter((w) => w && !STOP.has(w));
  const out: string[] = [];
  for (const w of words) for (const x of SYNONYMS[w] ?? [w]) if (!out.includes(stem(x))) out.push(stem(x));
  return out;
}
/** Edit distance with swaps counted once (so "anosn" is one step from "anson"). */
export function editDistance(a: string, b: string, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}
/** How well one typed word matches one title word, 0–1. */
export function wordMatch(q: string, t: string) {
  if (q === t) return 1;
  if (/^\d+$/.test(q) || /^\d+$/.test(t)) return 0;
  if (q.length >= 3 && t.startsWith(q)) return 0.85;
  if (t.length >= 4 && q.startsWith(t)) return 0.8;
  const dist = editDistance(q, t, 2);
  if (q.length >= 4 && dist <= 1) return 0.8;
  if (q.length >= 8 && t.length >= 8 && dist <= 2) return 0.65;
  return 0;
}
export type WikiHit = { path: string; title: string; section: string; score: number };
type Indexed = { page: Pick<WikiPage, "path" | "title" | "section" | "category" | "keywords" | "summary">; titleWords: string[]; titleJoined: string; body: Set<string> };
export type WikiSearchIndex = { items: Indexed[] };
export function buildSearchIndex(pages: Pick<WikiPage, "path" | "title" | "section" | "category" | "keywords" | "summary" | "text" | "infobox">[]): WikiSearchIndex {
  return {
    items: pages.map((p) => {
      const titleWords = normalizeQuery(p.title).split(" ").filter(Boolean).map(stem);
      const body = new Set(normalizeQuery(`${p.keywords} ${p.category} ${p.section} ${p.infobox.flat().join(" ")} ${p.text.slice(0, 6000)}`).split(" ").filter((w) => w.length > 2).map(stem));
      return { page: { path: p.path, title: p.title, section: p.section, category: p.category, keywords: p.keywords, summary: p.summary }, titleWords, titleJoined: titleWords.join(""), body };
    }),
  };
}
const SECTION_HINTS: Record<string, string> = { ship: "Ships", cannon: "Cannons", ammunition: "Ammunition", ammo: "Ammunition", port: "Ports", resource: "Resources", guide: "Guides", tool: "Tools", calculator: "Tools", simulator: "Tools" };
export function searchWiki(index: WikiSearchIndex, query: string, limit = 8): WikiHit[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const joined = normalizeQuery(query).replace(/ /g, "");
  const hinted = new Set(terms.map((t) => SECTION_HINTS[t]).filter(Boolean));
  const hits: WikiHit[] = [];
  for (const it of index.items) {
    if (!it.titleWords.length) continue;
    const perTitle = it.titleWords.map((t) => Math.max(0, ...terms.map((q) => wordMatch(q, t))));
    const titleCover = perTitle.reduce((a, b) => a + b, 0) / it.titleWords.length;
    const queryHits = terms.filter((q) => it.titleWords.some((t) => wordMatch(q, t) >= 0.65)).length;
    let score = titleCover * 70 + (queryHits / terms.length) * 15;
    // Whole names typed without spaces or slightly wrong ("alfatih", "12 apostlov").
    if (it.titleJoined.length >= 4) {
      const typed = terms.join("");
      if (joined === it.titleJoined || typed === it.titleJoined) score += 70;
      else if (joined.includes(it.titleJoined)) score += it.titleWords.length > 1 ? 45 : 25;
      else if (typed.length >= 4 && editDistance(typed, it.titleJoined, 2) <= (it.titleJoined.length >= 8 ? 2 : 1)) score += 50;
    }
    if (titleCover === 1 && queryHits === terms.length) score += 15;
    const bodyHits = terms.filter((q) => q.length > 2 && it.body.has(q)).length;
    score += (bodyHits / terms.length) * 12;
    if (hinted.has(it.page.section)) score += 6;
    if (it.page.section === "Categories") score -= 4;
    if (score >= 18) hits.push({ path: it.page.path, title: it.page.title, section: it.page.section, score: Math.round(score) });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.length - b.title.length).slice(0, limit);
}

// ---------------------------------------------------------------------------------------------------------------
// Picking the fact a question asks for.
const FIELD_WORDS: [RegExp, RegExp][] = [
  [/\b(hp|health|hull)\b/, /hull hp|^hp$|health/i],
  [/\b(armou?r|arm)\b/, /^armou?r/i],
  [/\b(speed|spd|fast|fastest|knots?)\b/, /^speed/i],
  [/\b(turn|turning|mobility|maneuverability|manoeuvrability|agility)\b/, /mobility|turn/i],
  [/\b(crew|sailors|men)\b/, /^crew/i],
  [/\b(cargo|hold|capacity)\b/, /cargo|hold/i],
  [/\b(rank|rate|tier|br)\b/, /^rank$|^tier|^rate/i],
  [/\b(class|type)\b/, /^class$|^type$/i],
  [/\b(faction|nation)\b/, /faction|nation/i],
  [/\b(damage|dmg|dps)\b/, /damage/i],
  [/\b(range|distance)\b/, /range|distance/i],
  [/\b(reload|rof|fire rate)\b/, /reload|rate of fire/i],
  [/\b(weight|heavy|mass)\b/, /weight|mass/i],
  [/\b(price|cost|costs|buy|sell|gold)\b/, /price|cost|gold/i],
  [/\b(slots?|upgrades?)\b/, /slot/i],
  [/\b(guns?|cannons?|broadside)\b/, /guns|cannons|broadside/i],
  [/\b(owner|owned|guild)\b/, /owner|guild/i],
  [/\b(caliber|calibre)\b/, /calib/i],
  [/\b(required|unlock|level)\b/, /required|unlock|level/i],
];
/** Infobox rows that answer the question (e.g. "anson armor?" → Armor), best first. */
export function pickFields(question: string, infobox: [string, string][]) {
  const q = normalizeQuery(question);
  const out: [string, string][] = [];
  for (const [ask, field] of FIELD_WORDS) if (ask.test(q)) for (const row of infobox) if (field.test(row[0]) && !out.includes(row)) out.push(row);
  return out;
}
