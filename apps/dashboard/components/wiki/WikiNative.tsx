// The BOM wiki rendered in the dashboard's own design: a home page of sections, and article pages with an infobox card,
// on-page contents, and the article body. The body is HTML the API has already cleaned (safe tags only, links rewritten).
// Pages built around interactive tools (3D hitboxes, simulators, the map) offer the original interactive version.
import Link from "next/link";
import WikiSearchBox from "./WikiSearchBox";
import styles from "./WikiNative.module.css";

type Page = {
  path: string;
  section: string;
  title: string;
  crumbs: { label: string; path: string | null }[];
  image: string | null;
  infobox: [string, string][];
  summary: string;
  headings: { level: number; id: string; text: string }[];
  html: string;
  interactive: boolean;
  generated: string | null;
};
type Home = { generated: string | null; sections: { name: string; count: number; pages: { title: string; path: string }[] }[]; categories: { title: string; path: string }[] };

export const wikiLink = (path: string) => (path === "index.html" ? "/dashboard/wiki" : `/dashboard/wiki?page=${encodeURIComponent(path)}`);
const asset = (path: string) => `/compendium/${path.split("/").map(encodeURIComponent).join("/")}`;
const interactiveLink = (path: string) => `/dashboard/wiki?page=${encodeURIComponent(path)}&view=interactive`;
const updated = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : null);

const SECTION_ORDER = ["Ships", "Cannons", "Ammunition", "Ports", "Resources", "Guides", "Articles", "Tools", "Missions", "Packs"];
const SECTION_NOTE: Record<string, string> = {
  Ships: "Stats, hit zones and how each hull compares",
  Cannons: "Range, reload, penetration and price",
  Ammunition: "What each shot does",
  Ports: "Production, shipyards and defences",
  Resources: "Where it comes from and what it makes",
  Guides: "Rules, events and how things work",
  Articles: "Longer reads on the game's systems",
  Tools: "Simulators, calculators and the ship builder",
};

export function WikiHome({ home }: { home: Home }) {
  const sections = [...home.sections].sort((a, b) => (SECTION_ORDER.indexOf(a.name) + 1 || 99) - (SECTION_ORDER.indexOf(b.name) + 1 || 99));
  return (
    <div className={styles.wiki}>
      <header className={styles.home}>
        <h1>BOM Wiki</h1>
        <p>Ships, guns, ports and guides for World of Sea Battle. Search the way you'd ask in chat: typos are fine.</p>
        <WikiSearchBox autoFocus />
        {updated(home.generated) && <small>Wiki data from {updated(home.generated)}</small>}
      </header>
      <div className={styles.sections}>
        {sections.map((s) => (
          <section key={s.name} className={styles.section}>
            <h2>
              {s.name} <span>{s.count}</span>
            </h2>
            {SECTION_NOTE[s.name] && <p>{SECTION_NOTE[s.name]}</p>}
            <ul>
              {s.pages.slice(0, s.name === "Tools" || s.name === "Guides" ? 14 : 10).map((p) => (
                <li key={p.path}>
                  <Link href={wikiLink(p.path)}>{p.title}</Link>
                </li>
              ))}
            </ul>
            {s.pages.length > 10 && (
              <details>
                <summary>All {s.count}</summary>
                <ul className={styles.all}>
                  {s.pages.map((p) => (
                    <li key={p.path}>
                      <Link href={wikiLink(p.path)}>{p.title}</Link>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        ))}
      </div>
      {home.categories.length > 0 && (
        <nav className={styles.categories} aria-label="Categories">
          <h2>Categories</h2>
          {home.categories.map((c) => (
            <Link key={c.path} href={wikiLink(c.path)}>
              {c.title}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

type PortState = { ownerTag: string | null; windowHour: number | null; protectionUntil: string | null; protectionUsed: boolean; liberations: { tag: string; expiresAt: string }[] } | null;
const timeLeft = (iso: string) => {
  const m = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000)),
    d = Math.floor(m / 1440),
    h = Math.floor((m % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m % 60}m`;
};
function PortNow({ port }: { port: NonNullable<PortState> }) {
  const protectedNow = port.protectionUntil && new Date(port.protectionUntil).getTime() > Date.now();
  const libs = port.liberations.filter((l) => new Date(l.expiresAt).getTime() > Date.now());
  return (
    <div className={styles.portNow}>
      <h2>Right now</h2>
      <dl>
        <div>
          <dt>Held by</dt>
          <dd>{port.ownerTag ?? "Not recorded"}</dd>
        </div>
        {port.windowHour != null && (
          <div>
            <dt>Battle hour</dt>
            <dd>{String(port.windowHour).padStart(2, "0")}:00 game time</dd>
          </div>
        )}
        <div>
          <dt>Protection</dt>
          <dd>{protectedNow ? `${timeLeft(port.protectionUntil!)} left` : port.protectionUsed ? "Used" : "Available"}</dd>
        </div>
        {libs.length > 0 && (
          <div>
            <dt>Liberated</dt>
            <dd>{libs.map((l) => `${l.tag} (${timeLeft(l.expiresAt)})`).join(", ")}</dd>
          </div>
        )}
      </dl>
      <Link href="/dashboard/port-battles/timers">Port Timers</Link>
    </div>
  );
}

export function WikiArticle({ page, port = null }: { page: Page; port?: PortState }) {
  const toc = page.headings.filter((h) => h.level === 2 && h.id);
  const hasSide = Boolean(page.image || page.infobox.length || toc.length > 2 || port);
  return (
    <div className={styles.wiki}>
      <div className={styles.bar}>
        <nav className={styles.crumbs} aria-label="Breadcrumb">
          {page.crumbs.map((c, i) => (
            <span key={i}>
              {c.path ? <Link href={wikiLink(c.path)}>{c.label === "Main Page" ? "Wiki" : c.label}</Link> : c.label}
              <i aria-hidden>›</i>
            </span>
          ))}
          <span aria-current="page">{page.title}</span>
        </nav>
        <WikiSearchBox compact />
      </div>
      <article className={styles.article}>
        <header className={styles.head}>
          <h1>{page.title}</h1>
          {page.interactive && (
            <Link className={styles.interactive} href={interactiveLink(page.path)}>
              Open the interactive version
            </Link>
          )}
        </header>
        <div className={hasSide ? styles.layout : styles.single}>
          <div className={styles.body} dangerouslySetInnerHTML={{ __html: page.html }} />
          {hasSide && <aside className={styles.side}>
            {(page.image || page.infobox.length > 0) && (
              <div className={styles.infobox}>
                {page.image && <img src={asset(page.image)} alt={page.title} />}
                {page.infobox.length > 0 && (
                  <dl>
                    {page.infobox.map(([k, v], i) => (
                      <div key={i}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
            {port && <PortNow port={port} />}
            {toc.length > 2 && (
              <nav className={styles.toc} aria-label="On this page">
                <h2>On this page</h2>
                {toc.map((h) => (
                  <a key={h.id} href={`#${h.id}`}>
                    {h.text}
                  </a>
                ))}
              </nav>
            )}
          </aside>}
        </div>
        {updated(page.generated) && <footer className={styles.foot}>Wiki data from {updated(page.generated)}</footer>}
      </article>
    </div>
  );
}

export function WikiNotFound({ page }: { page: string }) {
  return (
    <div className={styles.wiki}>
      <section className={styles.home}>
        <h1>That page isn't in the wiki</h1>
        <p>
          There's no page at <code>{page}</code>. It may have been renamed. Search for it instead:
        </p>
        <WikiSearchBox autoFocus />
        <Link href="/dashboard/wiki">Back to the wiki home</Link>
      </section>
    </div>
  );
}
