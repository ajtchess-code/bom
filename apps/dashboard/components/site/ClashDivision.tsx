// The Clash of Clans division on bandofmisfits.org, styled after the game's own interface: parchment panels and
// wooden boards on open sea. How to join, the clan at a glance, and its record. Only victories are ever listed.
import ArtPlaceholder from "./ArtPlaceholder";
import ClashTabs from "./ClashTabs";
import CopyTag from "./CopyTag";
import styles from "./ClashDivision.module.css";

type Win = { opponent: string; badge: string | null; stars: number; opponentStars: number; destruction: number; opponentDestruction?: number; teamSize?: number | null; endedAt?: string; round?: number | null };
export type ClashData = {
  configured: boolean;
  tag: string;
  link: string;
  updatedAt: string | null;
  clan: null | {
    name: string; level: number; members: number; maxMembers: number; badge: string | null; description: string; location: string | null; type: string | null;
    points: number; builderPoints: number; capitalPoints: number; capitalLeague: string | null; warLeague: string | null; warFrequency: string | null; warWinStreak: number | null;
    record: null | { wins: number; ties: number | null; losses: number | null; winRate: number | null };
    donations: { given: number; received: number };
  };
  roster: null | {
    averageTownHall: number | null; averageTrophies: number; openSpots: number; givenPerReceived: number | null;
    townHalls: { level: number; count: number }[];
    topDonors: { name: string; donations: number }[];
    members: { name: string; role: string; townHall: number | null; trophies: number; donations: number; received: number }[];
  };
  warStats: null | { wars: number; avgStars: number | null; opponentAvgStars: number | null; avgDestruction: number | null; opponentAvgDestruction: number | null; attackUsage: number | null };
  wars: Win[];
  cwl: {
    current: null | { season: string; league: string | null; status: string; roundsPlayed: number; rounds: number; rank: number | null; clans: number; wins: Win[]; standings: { rank: number; name: string; badge: string | null; stars: number; destruction: number; wars: number; us: boolean }[] };
    seasons: { season: string; league: string | null; wins: Win[] }[];
  };
  capital: null | { league: string | null; points: number; districts: { name: string; level: number }[]; raids: { endedAt: string | null; loot: number; medals: number; districts: number; raiders: number }[]; topLooters: { name: string; loot: number }[] };
};

type Art = { banner: string | null; bannerTall: string | null; backdrop: string | null };

const DEFAULT_TAG = "#2CU0CLQ9J";
const n = (v: number) => v.toLocaleString("en-US");
const short = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K` : String(v));
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");
const pct = (v: number) => `${Number(v.toFixed(1))}%`;
const FREQUENCY: Record<string, string> = { always: "Always at war", moreThanOncePerWeek: "Wars twice a week", oncePerWeek: "Wars weekly", lessThanOncePerWeek: "Wars now and then", never: "No wars" };
const seasonName = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : s;
};

function Badge({ src }: { src: string | null }) {
  return src ? <img className={styles.badge} src={src} alt="" width={24} height={24} loading="lazy" /> : <span className={styles.badgeBlank} aria-hidden="true" />;
}
const Clan = ({ badge, name }: { badge: string | null; name: string }) => (
  <span className={styles.clan}>
    <Badge src={badge} />
    <bdi>{name}</bdi>
  </span>
);
const Stars = ({ us, them }: { us: number; them: number }) => (
  <span className={styles.score}>
    <b>{us}</b>
    <span>–</span>
    {them}
  </span>
);

export default function ClashDivision({ data, art }: { data: ClashData | null; art: Art }) {
  const tag = data?.tag ?? DEFAULT_TAG;
  const link = data?.link ?? `https://link.clashofclans.com/en?action=OpenClanProfile&tag=${tag.slice(1)}`;
  const c = data?.clan, r = data?.roster, cwl = data?.cwl.current, cap = data?.capital;
  const maxTh = Math.max(1, ...(r?.townHalls ?? []).map((t) => t.count));
  const maxLoot = Math.max(1, ...(cap?.topLooters ?? []).map((l) => l.loot));

  const tabs = !data || !c ? [] : [
    {
      id: "wars",
      label: "War wins",
      content: (
        <>
          {data.warStats && (
            <dl className={styles.facts}>
              {data.warStats.avgStars != null && (<div><dt>Stars per attack</dt><dd><b>{data.warStats.avgStars.toFixed(2)}</b>{data.warStats.opponentAvgStars != null && <span>vs {data.warStats.opponentAvgStars.toFixed(2)}</span>}</dd></div>)}
              {data.warStats.avgDestruction != null && (<div><dt>Destruction per attack</dt><dd><b>{data.warStats.avgDestruction}%</b>{data.warStats.opponentAvgDestruction != null && <span>vs {data.warStats.opponentAvgDestruction}%</span>}</dd></div>)}
              {data.warStats.attackUsage != null && (<div><dt>Attacks used</dt><dd><b>{data.warStats.attackUsage}%</b><span>last {data.warStats.wars} wars</span></dd></div>)}
            </dl>
          )}
          {data.wars.length ? (
            <ul className={styles.results}>
              {data.wars.map((w, i) => (
                <li key={i} className={styles.warRow}>
                  <Clan badge={w.badge} name={w.opponent} />
                  <Stars us={w.stars} them={w.opponentStars} />
                  <span className={styles.detail}>{pct(w.destruction)}{w.teamSize ? ` · ${w.teamSize}v${w.teamSize}` : ""}</span>
                  <span className={styles.when}>{day(w.endedAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>Our next victory will show up here.</p>
          )}
        </>
      ),
    },
    {
      id: "league",
      label: "Clan War League",
      content: cwl ? (
        <>
          <dl className={styles.facts}>
            <div><dt>{seasonName(cwl.season)}</dt><dd><b>{cwl.league ?? c.warLeague ?? "Unranked"}</b><span>{cwl.status}, round {Math.min(cwl.roundsPlayed, cwl.rounds)} of {cwl.rounds}</span></dd></div>
            <div><dt>Group rank</dt><dd><b>{cwl.rank ? `#${cwl.rank}` : "–"}</b><span>of {cwl.clans} clans</span></dd></div>
            <div><dt>Rounds won</dt><dd><b>{cwl.wins.length}</b><span>this season</span></dd></div>
          </dl>
          <div className={styles.split}>
            <div>
              <h4>Rounds won</h4>
              {cwl.wins.length ? (
                <ul className={styles.results}>
                  {cwl.wins.map((w) => (
                    <li key={w.round ?? w.opponent}>
                      <span className={styles.win}>Round {w.round}</span>
                      <Clan badge={w.badge} name={w.opponent} />
                      <Stars us={w.stars} them={w.opponentStars} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>No rounds finished yet this season.</p>
              )}
            </div>
            <div>
              <h4>Standings</h4>
              <table className={styles.table}>
                <thead><tr><th scope="col" className={styles.num}>#</th><th scope="col">Clan</th><th scope="col" className={styles.num}>Stars</th><th scope="col" className={styles.num}>Destr.</th></tr></thead>
                <tbody>
                  {cwl.standings.map((s) => (
                    <tr key={s.rank} className={s.us ? styles.us : undefined}>
                      <td><span className={styles.rank} data-rank={s.rank}>{s.rank}</span></td>
                      <td><Clan badge={s.badge} name={s.name} /></td>
                      <td className={styles.num}>{s.stars}</td>
                      <td className={styles.num}>{pct(s.destruction)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {data.cwl.seasons.length > 0 && (
            <>
              <h4>Earlier seasons</h4>
              <ul className={styles.seasons}>
                {data.cwl.seasons.map((s) => (
                  <li key={s.season}><b>{seasonName(s.season)}</b> {s.league ? `(${s.league})` : ""}: won against {s.wins.map((w) => w.opponent).join(", ")}</li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <p className={styles.empty}>The next league season starts at the beginning of the month.</p>
      ),
    },
    ...(r ? [{
      id: "roster",
      label: "Roster",
      content: (
        <>
          <dl className={styles.facts}>
            <div><dt>Members</dt><dd><b>{c.members}</b><span>{r.openSpots ? `${r.openSpots} spots open` : "Full"}</span></dd></div>
            <div><dt>Avg Town Hall</dt><dd><b>{r.averageTownHall ?? "–"}</b></dd></div>
            <div><dt>Avg trophies</dt><dd><b>{n(r.averageTrophies)}</b></dd></div>
            <div><dt>Given per received</dt><dd><b>{r.givenPerReceived != null ? r.givenPerReceived.toFixed(2) : "–"}</b></dd></div>
          </dl>
          <div className={styles.split}>
            <div>
              <h4>Town Hall levels</h4>
              <ul className={styles.bars} aria-label="Members at each Town Hall level">
                {r.townHalls.map((t) => (
                  <li key={t.level} aria-label={`Town Hall ${t.level}: ${t.count}`}>
                    <span>{t.count}</span>
                    <i style={{ height: `${Math.max(8, (t.count / maxTh) * 100)}%` }} />
                    <span>{t.level}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Top donors</h4>
              <ol className={styles.leaders}>
                {r.topDonors.map((d) => (<li key={d.name}><bdi>{d.name}</bdi><b>{n(d.donations)}</b></li>))}
              </ol>
            </div>
          </div>
          <details className={styles.members}>
            <summary>Show all {r.members.length} members</summary>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col" className={styles.num}>TH</th><th scope="col" className={styles.num}>Trophies</th><th scope="col" className={styles.num}>Donated</th><th scope="col" className={styles.num}>Received</th></tr></thead>
                <tbody>
                  {r.members.map((m, i) => (
                    <tr key={`${m.name}-${i}`}>
                      <td><bdi>{m.name}</bdi></td>
                      <td><span className={styles.role} data-role={m.role}>{m.role}</span></td>
                      <td className={styles.num}>{m.townHall ?? ""}</td>
                      <td className={styles.num}>{n(m.trophies)}</td>
                      <td className={styles.num}>{n(m.donations)}</td>
                      <td className={styles.num}>{n(m.received)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ),
    }] : []),
    ...(cap && (cap.raids.length || cap.districts.length) ? [{
      id: "capital",
      label: "Clan Capital",
      content: (
        <>
          <dl className={styles.facts}>
            <div><dt>Capital league</dt><dd><b>{cap.league ?? "Unranked"}</b><span>{n(cap.points)} capital points</span></dd></div>
            {cap.raids[0] && <div><dt>Last raid weekend</dt><dd><b>{short(cap.raids[0].loot)}</b><span>capital gold looted</span></dd></div>}
            {cap.raids[0] && <div><dt>Raid medals</dt><dd><b>{cap.raids[0].medals}</b><span>{cap.raids[0].districts} districts destroyed</span></dd></div>}
          </dl>
          {cap.districts.length > 0 && (
            <ul className={styles.chips}>{cap.districts.map((d) => (<li key={d.name}>{d.name} <b>{d.level}</b></li>))}</ul>
          )}
          <div className={styles.split}>
            <div className={styles.scroll}>
              <h4>Raid weekends</h4>
              <table className={styles.table}>
                <thead><tr><th scope="col">Ended</th><th scope="col" className={styles.num}>Loot</th><th scope="col" className={styles.num}>Medals</th><th scope="col" className={styles.num}>Districts</th><th scope="col" className={styles.num}>Raiders</th></tr></thead>
                <tbody>
                  {cap.raids.map((raid, i) => (
                    <tr key={i}><td>{day(raid.endedAt)}</td><td className={styles.num}>{short(raid.loot)}</td><td className={styles.num}>{raid.medals}</td><td className={styles.num}>{raid.districts}</td><td className={styles.num}>{raid.raiders}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {cap.topLooters.length > 0 && (
              <div>
                <h4>Top looters</h4>
                <ol className={styles.leaders}>
                  {cap.topLooters.map((l) => (
                    <li key={l.name}><bdi>{l.name}</bdi><span className={styles.meter}><i style={{ width: `${(l.loot / maxLoot) * 100}%` }} /></span><b>{short(l.loot)}</b></li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </>
      ),
    }] : []),
  ];

  return (
    <section className={styles.clash} id="clash" aria-labelledby="clash-title">
      <div className={styles.banner}>
        {art.banner ? (
          <picture>
            {art.bannerTall && <source media="(max-width: 700px)" srcSet={art.bannerTall} />}
            <img src={art.banner} alt="Pirate crews of Clash of Clans style troops battling ship to ship" />
          </picture>
        ) : (
          <ArtPlaceholder piece="clashBanner" also={[...(art.bannerTall ? [] : ["clashBannerTall" as const])]} className={styles.placeholder} />
        )}
      </div>

      <div className={styles.board} style={art.backdrop ? { backgroundImage: `linear-gradient(180deg, rgb(13 39 66 / 0.8), rgb(9 28 48 / 0.97) 38%), url(${art.backdrop})` } : undefined}>
        <header className={styles.title}>
          <h2 id="clash-title">Clash of Clans division</h2>
          <p>The same crew, raiding on dry land. We war every week, push Clan War League together and keep each other's castles full.</p>
        </header>

        <div className={styles.top}>
          <article className={`${styles.card} ${styles.clanCard}`} aria-label="Our clan">
            {c?.badge ? <img className={styles.crest} src={c.badge} alt="" width={96} height={96} /> : null}
            <div>
              <h3>{c?.name ?? "Band Of Misfits"}</h3>
              <p className={styles.tagLine}>{tag}</p>
              {c?.description && <p className={styles.motto}>“{c.description}”</p>}
              {c && (
                <ul className={styles.pills}>
                  <li>Level {c.level}</li>
                  <li>{c.members}/{c.maxMembers} members</li>
                  {c.warLeague && <li>{c.warLeague}</li>}
                  {c.location && <li>{c.location}</li>}
                  {c.type && <li>{c.type}</li>}
                </ul>
              )}
            </div>
          </article>

          <aside className={`${styles.card} ${styles.join}`} aria-labelledby="clash-join">
            <h3 id="clash-join">Join the clan</h3>
            <p>Search for our clan tag in Clash of Clans, then send a request and mention the Band of Misfits Discord.</p>
            <CopyTag value={tag} className={styles.copy} buttonClassName={styles.copyButton} />
            <a className={styles.go} href={link}>Open in Clash of Clans</a>
          </aside>
        </div>

        {c ? (
          <>
            <dl className={styles.strip}>
              <div><dt>Clan points</dt><dd>{short(c.points)}</dd></div>
              <div><dt>War record</dt><dd>{c.record ? [c.record.wins, c.record.ties, c.record.losses].filter((v) => v != null).join("-") : "Private"}</dd>{c.record?.winRate != null && <span>{c.record.winRate}% wins</span>}</div>
              <div><dt>Win streak</dt><dd>{c.warWinStreak ?? "–"}</dd></div>
              <div><dt>War league</dt><dd>{c.warLeague?.replace(/ League/, "") ?? "–"}</dd>{c.warFrequency && <span>{FREQUENCY[c.warFrequency] ?? ""}</span>}</div>
              <div><dt>Capital</dt><dd>{n(c.capitalPoints)}</dd>{c.capitalLeague && <span>{c.capitalLeague}</span>}</div>
              <div><dt>Donations</dt><dd>{short(c.donations.given)}</dd><span>{short(c.donations.received)} received</span></div>
            </dl>
            <ClashTabs tabs={tabs} styles={styles} />
            {data?.updatedAt && <p className={styles.updated}>From the Clash of Clans API, updated {new Date(data.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago", timeZoneName: "short" })}.</p>}
          </>
        ) : (
          <p className={`${styles.card} ${styles.pending}`}>Live clan stats, war wins and league results appear here once the clan feed is connected.</p>
        )}
      </div>
    </section>
  );
}
