// The Clash of Clans division on bandofmisfits.org: how to apply, the clan at a glance, and its victories.
// Data comes from the API's Clash of Clans feed; only wins are ever listed.
import ArtPlaceholder from "./ArtPlaceholder";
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
const FREQUENCY: Record<string, string> = { always: "Always", moreThanOncePerWeek: "Twice a week or more", oncePerWeek: "Once a week", lessThanOncePerWeek: "Now and then", never: "Never" };
const seasonName = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : s;
};

function Badge({ src, size = 22 }: { src: string | null; size?: number }) {
  return src ? <img className={styles.badge} src={src} alt="" width={size} height={size} loading="lazy" /> : <span className={styles.badgeBlank} style={{ width: size, height: size }} aria-hidden="true" />;
}

function Stat({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className={styles.stat}>
      <dt>{label}</dt>
      <dd>
        <b>{value}</b>
        {note ? <span>{note}</span> : null}
      </dd>
    </div>
  );
}

export default function ClashDivision({ data, art }: { data: ClashData | null; art: Art }) {
  const tag = data?.tag ?? DEFAULT_TAG;
  const link = data?.link ?? `https://link.clashofclans.com/en?action=OpenClanProfile&tag=${tag.slice(1)}`;
  const c = data?.clan, r = data?.roster, cwl = data?.cwl.current;
  const maxTh = Math.max(1, ...(r?.townHalls ?? []).map((t) => t.count));
  const maxLoot = Math.max(1, ...(data?.capital?.topLooters ?? []).map((l) => l.loot));
  const pastWins = data?.cwl.seasons ?? [];

  return (
    <section className={styles.clash} id="clash" aria-labelledby="clash-title">
      <div className={styles.banner}>
        {art.banner ? (
          <picture>
            {art.bannerTall && <source media="(max-width: 700px)" srcSet={art.bannerTall} />}
            <img src={art.banner} alt="The Misfits' pirate crew at sea in Clash of Clans style, firing on a rival ship" />
          </picture>
        ) : (
          <ArtPlaceholder piece="clashBanner" also={[...(art.bannerTall ? [] : ["clashBannerTall" as const]), ...(art.backdrop ? [] : ["clashBackdrop" as const])]} className={styles.placeholder} />
        )}
        <div className={styles.bannerText}>
          <h2 id="clash-title">Clash of Clans division</h2>
          <p>The same crew, raiding on dry land. We war every week, push Clan War League together and fill each other's castles.</p>
        </div>
      </div>

      <div className={styles.head} style={art.backdrop ? { backgroundImage: `linear-gradient(rgb(245 237 220 / 0.86), rgb(245 237 220 / 0.94)), url(${art.backdrop})` } : undefined}>
        <div className={styles.identity}>
          {c?.badge ? <img className={styles.crest} src={c.badge} alt="" width={112} height={112} /> : null}
          <div>
            <h3>
              {c?.name ?? "Band Of Misfits"} <span className={styles.tag}>{tag}</span>
            </h3>
            {c && (
              <p className={styles.meta}>
                <span>Level {c.level}</span>
                <span>
                  {c.members}/{c.maxMembers} members
                </span>
                {c.location && <span>{c.location}</span>}
                {c.type && <span>{c.type}</span>}
              </p>
            )}
            {c?.description && <p className={styles.motto}>{c.description}</p>}
          </div>
        </div>

        <aside className={styles.apply} aria-labelledby="clash-apply">
          <h3 id="clash-apply">Apply to the clan</h3>
          <ol>
            <li>
              In Clash of Clans, search for our clan tag
              <CopyTag value={tag} className={styles.copy} buttonClassName={styles.copyButton} />
            </li>
            <li>Send a join request and say you're from the Band of Misfits Discord.</li>
          </ol>
          <a className={styles.open} href={link}>
            Open our clan in the game
          </a>
        </aside>
      </div>

      {c ? (
        <dl className={styles.strip}>
          <Stat label="Clan points" value={short(c.points)} note={c.builderPoints ? `${short(c.builderPoints)} builder base` : null} />
          <Stat label="War record" value={c.record ? [c.record.wins, c.record.ties, c.record.losses].filter((v) => v != null).join("-") : "Private"} note={c.record?.winRate != null ? `Win rate ${c.record.winRate}%` : null} />
          <Stat label="Win streak" value={c.warWinStreak != null ? String(c.warWinStreak) : "-"} />
          <Stat label="War league" value={c.warLeague ?? "Unranked"} note={c.warFrequency ? FREQUENCY[c.warFrequency] ?? null : null} />
          <Stat label="Capital points" value={n(c.capitalPoints)} note={c.capitalLeague} />
          <Stat label="Donations" value={short(c.donations.given)} note={`Received ${n(c.donations.received)}`} />
        </dl>
      ) : (
        <p className={styles.pending}>Live clan stats appear here once the clan feed is connected.</p>
      )}

      {c && (
        <div className={styles.body}>
          <section className={styles.block} aria-labelledby="clash-wars">
            <header>
              <h3 id="clash-wars">War victories</h3>
              {data!.wars.length > 0 && <span>Latest {data!.wars.length}</span>}
            </header>
            {data!.warStats && (
              <dl className={styles.mini}>
                {data!.warStats.avgStars != null && <Stat label="Avg stars per attack" value={data!.warStats.avgStars.toFixed(2)} note={data!.warStats.opponentAvgStars != null ? `vs ${data!.warStats.opponentAvgStars.toFixed(2)}` : null} />}
                {data!.warStats.avgDestruction != null && <Stat label="Avg destruction" value={`${data!.warStats.avgDestruction}%`} note={data!.warStats.opponentAvgDestruction != null ? `vs ${data!.warStats.opponentAvgDestruction}%` : null} />}
                {data!.warStats.attackUsage != null && <Stat label="Attacks used" value={`${data!.warStats.attackUsage}%`} note={`Last ${data!.warStats.wars} war${data!.warStats.wars === 1 ? "" : "s"}`} />}
              </dl>
            )}
            {data!.wars.length ? (
              <div className={styles.scroll}>
                <table className={styles.table}>
                  <thead>
                    <tr><th scope="col">Opponent</th><th scope="col" className={styles.num}>Stars</th><th scope="col" className={styles.num}>Destruction</th><th scope="col" className={styles.num}>Size</th><th scope="col" className={styles.num}>Ended</th></tr>
                  </thead>
                  <tbody>
                    {data!.wars.map((w, i) => (
                      <tr key={i}>
                        <td><span className={styles.clan}><Badge src={w.badge} />{w.opponent}</span></td>
                        <td className={styles.num}>{w.stars}-{w.opponentStars}</td>
                        <td className={styles.num}>{pct(w.destruction)} / {pct(w.opponentDestruction ?? 0)}</td>
                        <td className={styles.num}>{w.teamSize ? `${w.teamSize}v${w.teamSize}` : ""}</td>
                        <td className={styles.num}>{day(w.endedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.empty}>Our next win will show up here.</p>
            )}
          </section>

          <section className={styles.block} aria-labelledby="clash-cwl">
            <header>
              <h3 id="clash-cwl">Clan War League</h3>
              {cwl && <span>{seasonName(cwl.season)}</span>}
            </header>
            {cwl ? (
              <>
                <dl className={styles.mini}>
                  <Stat label="League" value={cwl.league ?? c.warLeague ?? "Unranked"} />
                  <Stat label="Status" value={cwl.status} note={`Round ${Math.min(cwl.roundsPlayed, cwl.rounds)} of ${cwl.rounds}`} />
                  <Stat label="Group rank" value={cwl.rank ? `#${cwl.rank}` : "-"} note={`of ${cwl.clans} clans`} />
                </dl>
                <h4>Rounds won</h4>
                {cwl.wins.length ? (
                  <ul className={styles.rounds}>
                    {cwl.wins.map((w) => (
                      <li key={w.round ?? w.opponent}>
                        <span className={styles.round}>Round {w.round}</span>
                        <span className={styles.clan}><Badge src={w.badge} />{w.opponent}</span>
                        <span className={styles.score}>{w.stars}-{w.opponentStars}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.empty}>No rounds finished yet this season.</p>
                )}
                <h4>Standings</h4>
                <div className={styles.scroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr><th scope="col" className={styles.num}>#</th><th scope="col">Clan</th><th scope="col" className={styles.num}>Stars</th><th scope="col" className={styles.num}>Avg destruction</th><th scope="col" className={styles.num}>Wars</th></tr>
                    </thead>
                    <tbody>
                      {cwl.standings.map((s) => (
                        <tr key={s.rank} className={s.us ? styles.us : undefined}>
                          <td className={styles.num}>{s.rank}</td>
                          <td><span className={styles.clan}><Badge src={s.badge} />{s.name}</span></td>
                          <td className={styles.num}>{s.stars}</td>
                          <td className={styles.num}>{pct(s.destruction)}</td>
                          <td className={styles.num}>{s.wars}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className={styles.empty}>The next league season starts at the beginning of the month.</p>
            )}
            {pastWins.length > 0 && (
              <>
                <h4>Earlier seasons</h4>
                <ul className={styles.seasons}>
                  {pastWins.map((s) => (
                    <li key={s.season}>
                      <b>{seasonName(s.season)}</b>
                      <span>{s.league ?? ""}</span>
                      <span>{s.wins.length} round{s.wins.length === 1 ? "" : "s"} won: {s.wins.map((w) => w.opponent).join(", ")}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {r && (
            <section className={styles.block} aria-labelledby="clash-roster">
              <header>
                <h3 id="clash-roster">Roster</h3>
                <span>{c.members} members</span>
              </header>
              <div className={styles.split}>
                <div>
                  <dl className={styles.mini}>
                    <Stat label="Members" value={String(c.members)} note={r.openSpots ? `${r.openSpots} open spots` : "Full"} />
                    <Stat label="Avg Town Hall" value={r.averageTownHall != null ? String(r.averageTownHall) : "-"} />
                    <Stat label="Avg trophies" value={n(r.averageTrophies)} />
                    <Stat label="Given per received" value={r.givenPerReceived != null ? r.givenPerReceived.toFixed(2) : "-"} />
                  </dl>
                  <h4>Town Hall levels</h4>
                  <ul className={styles.bars} aria-label="Members at each Town Hall level">
                    {r.townHalls.map((t) => (
                      <li key={t.level} aria-label={`Town Hall ${t.level}: ${t.count}`}>
                        <span className={styles.count}>{t.count}</span>
                        <span className={styles.bar} style={{ height: `${Math.max(6, (t.count / maxTh) * 100)}%` }} />
                        <span className={styles.level}>{t.level}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4>Top donors</h4>
                  <ol className={styles.leaders}>
                    {r.topDonors.map((d) => (
                      <li key={d.name}><span>{d.name}</span><b>{n(d.donations)}</b></li>
                    ))}
                  </ol>
                </div>
              </div>
              <details className={styles.members}>
                <summary>Show all {r.members.length} members</summary>
                <div className={styles.scroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr><th scope="col" className={styles.num}>#</th><th scope="col">Name</th><th scope="col">Role</th><th scope="col" className={styles.num}>TH</th><th scope="col" className={styles.num}>Trophies</th><th scope="col" className={styles.num}>Donated</th><th scope="col" className={styles.num}>Received</th></tr>
                    </thead>
                    <tbody>
                      {r.members.map((m, i) => (
                        <tr key={`${m.name}-${i}`}>
                          <td className={styles.num}>{i + 1}</td>
                          <td>{m.name}</td>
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
            </section>
          )}

          {data!.capital && (data!.capital.raids.length > 0 || data!.capital.districts.length > 0) && (
            <section className={styles.block} aria-labelledby="clash-capital">
              <header>
                <h3 id="clash-capital">Clan Capital</h3>
                {data!.capital.league && <span>{data!.capital.league}</span>}
              </header>
              {data!.capital.districts.length > 0 && (
                <ul className={styles.chips}>
                  {data!.capital.districts.map((d) => (
                    <li key={d.name}>{d.name} level {d.level}</li>
                  ))}
                </ul>
              )}
              <div className={styles.split}>
                <div className={styles.scroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr><th scope="col">Raid weekend</th><th scope="col" className={styles.num}>Capital loot</th><th scope="col" className={styles.num}>Raid medals</th><th scope="col" className={styles.num}>Districts destroyed</th><th scope="col" className={styles.num}>Raiders</th></tr>
                    </thead>
                    <tbody>
                      {data!.capital.raids.map((raid, i) => (
                        <tr key={i}>
                          <td>{day(raid.endedAt)}</td>
                          <td className={styles.num}>{short(raid.loot)}</td>
                          <td className={styles.num}>{raid.medals}</td>
                          <td className={styles.num}>{raid.districts}</td>
                          <td className={styles.num}>{raid.raiders}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data!.capital.topLooters.length > 0 && (
                  <div>
                    <h4>Top looters, last raid weekend</h4>
                    <ol className={styles.leaders}>
                      {data!.capital.topLooters.map((l) => (
                        <li key={l.name}>
                          <span>{l.name}</span>
                          <span className={styles.meter}><span style={{ width: `${(l.loot / maxLoot) * 100}%` }} /></span>
                          <b>{short(l.loot)}</b>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </section>
          )}
          {data!.updatedAt && <p className={styles.updated}>Clan data from the Clash of Clans API, updated {new Date(data!.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago", timeZoneName: "short" })}.</p>}
        </div>
      )}
    </section>
  );
}
