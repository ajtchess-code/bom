"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import RankingSubmissions from "./RankingSubmissions";
import OcrReviewCenter from "./OcrReviewCenter";
import Link from "next/link";
import { stripDuplicateGuildPrefix } from "@bom/shared";
import { api, fmt, rateLabel } from "./port-battles/helpers";
import styles from "./RankingsDashboard.module.css";

type Side = "ALLY" | "ENEMY" | "ALL";
type ViewTab = "players" | "top10" | "attendance" | "ship" | "rate" | "port" | "size" | "enemyGuild" | "faction" | "timer";

const VIEW_TABS: [ViewTab, string][] = [
  ["players", "Leaderboard"],
  ["top10", "Top 10"],
  ["attendance", "Attendance"],
  ["ship", "By Ship"],
  ["rate", "By Rate"],
  ["port", "By Port"],
  ["size", "By Battle Size"],
  ["enemyGuild", "By Enemy Guild"],
  ["faction", "By Faction"],
  ["timer", "By Timer"],
];

const fmtNum = (n: number) => Number(n || 0).toLocaleString();
const fmtDmg = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export default function RankingsDashboard({ officer }: { officer: boolean }) {
  const [side, setSide] = useState<Side>("ALLY");
  const [tab, setTab] = useState<ViewTab>("players");
  const [query, setQuery] = useState("");
  const [ship, setShip] = useState("");
  const [rate, setRate] = useState("");
  const [port, setPort] = useState("");
  const [size, setSize] = useState("");
  const [enemyGuild, setEnemyGuild] = useState("");
  const [faction, setFaction] = useState("");
  const [timer, setTimer] = useState("");
  const [role, setRole] = useState("");
  const [guild, setGuild] = useState("");
  const [sort, setSort] = useState("score");

  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [captains, setCaptains] = useState<any[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [selectedPlayerKey, setSelectedPlayerKey] = useState<string | null>(null);

  const buildQuery = useCallback(() => {
    const p = new URLSearchParams();
    p.set("side", side);
    p.set("sort", tab === "attendance" ? "attendance" : sort);
    if (query.trim()) p.set("q", query.trim());
    if (ship) p.set("ship", ship);
    if (rate) p.set("rate", rate);
    if (port) p.set("port", port);
    if (size) p.set("size", size);
    if (enemyGuild) p.set("enemyGuild", enemyGuild);
    if (faction) p.set("faction", faction);
    if (timer) p.set("timer", timer);
    if (role) p.set("role", role);
    if (guild) p.set("guild", guild);
    return p.toString();
  }, [side, tab, sort, query, ship, rate, port, size, enemyGuild, faction, timer, role, guild]);

  const loadIdRef = useRef(0);

  const load = useCallback(() => {
    const id = ++loadIdRef.current;
    return api(`/rankings?${buildQuery()}`)
      .then((d) => {
        if (loadIdRef.current !== id) return;
        setData(d);
        setError("");
      })
      .catch((e) => {
        if (loadIdRef.current !== id) return;
        setError(e.message);
      });
  }, [buildQuery]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 120);
    return () => clearTimeout(t);
  }, [load]);

  // Poll while a retroactive AAR backfill scan is running.
  useEffect(() => {
    if (!data?.backfill?.running) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [data?.backfill?.running, load]);

  function clearFilters() {
    setQuery("");
    setShip("");
    setRate("");
    setPort("");
    setSize("");
    setEnemyGuild("");
    setFaction("");
    setTimer("");
    setRole("");
    setGuild("");
  }

  const hasFilters = Boolean(query || ship || rate || port || size || enemyGuild || faction || timer || role || guild);

  async function startBackfill(force = false) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await api("/rankings/backfill", { method: "POST", body: JSON.stringify({ force }) });
      setNotice(force ? "Preparing OCR previews in the background…" : "Scanning unparsed AAR screenshots in the background…");
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function recalculateRatings() {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const r = await api("/rankings/recalculate-ratings", { method: "POST", body: "{}" });
      setNotice(`Ratings updated (${r.updated} changed across ${r.totalAutoPlayers} players).`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function applySplitFilter(dimension: ViewTab, key: string) {
    if (dimension === "ship") setShip(key);
    else if (dimension === "rate") setRate(key);
    else if (dimension === "port") setPort(key);
    else if (dimension === "size") setSize(key);
    else if (dimension === "enemyGuild") setEnemyGuild(key);
    else if (dimension === "faction") setFaction(key);
    else if (dimension === "timer") setTimer(String(Number(key)));
    setTab("players");
  }

  const isOfficer = Boolean(data?.officer ?? officer);
  const leaderboard: any[] = data?.leaderboard ?? [];
  const facets = data?.facets ?? {};
  const splits = data?.splits ?? {};
  const backfill = data?.backfill;
  async function manage(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function resetRankings() {
    const preview = await api("/rankings/reset");
    const confirmation = window.prompt(
      `Reset North American rankings across all filters? This clears ${preview.battles} battles from standings, ${preview.appearances} appearances and all ${preview.grades} stored grades, including officer grades. AARs, screenshots, guild assignments and name merges stay intact. Type RESET RANKINGS to start a new period.`,
    );
    if (confirmation !== "RESET RANKINGS") return;
    await api("/rankings/reset", { method: "POST", body: JSON.stringify({ preview, confirmation }) });
    setMergeOpen(false);
    setSelectedPlayerKey(null);
    clearFilters();
    await load();
    setNotice("Rankings reset. Earlier AARs remain available for review.");
  }

  async function toggleMerge() {
    if (mergeOpen) {
      setMergeOpen(false);
      return;
    }
    const res = await api("/rankings/admin-players");
    setCaptains(res.players);
    setSource("");
    setTarget("");
    setMergeOpen(true);
  }

  const from = captains.find((c) => c.playerKey === source);
  const into = captains.find((c) => c.playerKey === target);
  const overlap = from?.battleIds.filter((id: string) => into?.battleIds.includes(id)).length ?? 0;
  async function merge() {
    if (!from || !into || source === target) return;
    if (
      !window.confirm(
        `Merge ${from.name} into ${into.name} permanently? ${overlap} shared battles will count once. ${into.name} wins any conflicting battle rows, guild assignments or grades. Future scans of both names will count toward ${into.name}.`,
      )
    )
      return;
    await api("/rankings/merge", { method: "POST", body: JSON.stringify({ source, target, confirmation: "MERGE" }) });
    setMergeOpen(false);
    setQuery("");
    setNotice(`Merged ${from.name} into ${into.name}.`);
    await load();
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>Port Battle Rankings · North America</h1>
          <p>
            Each captain earns points from AARs. Points = total battle scores ÷ (battles played + 10). Average-based Top 10 boards
            require five battles.
            {data?.since && <strong> Current period began {fmt(data.since)}.</strong>}
          </p>
        </div>
        <div className={styles.headControls}>
          <input
            type="search"
            className={styles.search}
            placeholder="Find captain, IGN, guild or ship…"
            aria-label="Find captain, IGN, guild or ship"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {data?.canReset && (
            <button className="outlineButton" disabled={busy} onClick={() => void manage(resetRankings)}>
              Reset rankings
            </button>
          )}
          {isOfficer && (
            <>
              <button
                type="button"
                className="outlineButton"
                disabled={busy || backfill?.running}
                onClick={() => void startBackfill(false)}
              >
                {backfill?.running ? `Scanning ${backfill.processedBattles}/${backfill.totalBattles}…` : "Scan pending AARs"}
              </button>
              <button type="button" className="outlineButton" disabled={busy} onClick={() => void recalculateRatings()}>
                Recalculate Ratings
              </button>
              <button className="outlineButton" aria-expanded={reviewOpen} onClick={() => setReviewOpen(!reviewOpen)}>
                OCR Review Center
              </button>
              <button
                className="outlineButton"
                disabled={busy}
                aria-expanded={mergeOpen}
                onClick={() => void manage(toggleMerge)}
              >
                Merge captains
              </button>
              <Link href="/dashboard/admin/rankings" className="outlineButton">
                Manage Guilds
              </Link>
              <Link href="/dashboard/admin/rankings?tab=import" className="outlineButton">
                Import Screenshots
              </Link>
            </>
          )}
        </div>
      </header>

      {isOfficer && <RankingSubmissions reload={load} />}
      {isOfficer && reviewOpen && (
        <OcrReviewCenter
          guildOptions={data?.guildOptions}
          reload={load}
          running={Boolean(backfill?.running || busy)}
          scan={() => void startBackfill(true)}
        />
      )}
      {isOfficer && mergeOpen && (
        <section className="panel" aria-label="Merge captains">
          <h2>Merge in-game names</h2>
          <p>
            Use this for a renamed captain or two spellings of one name. Both names will credit the same captain in future
            battles.
          </p>
          <div className={styles.headControls}>
            {["Merge this entry", "Keep this captain"].map((label, i) => (
              <label key={label}>
                {label}
                <select value={i ? target : source} onChange={(e) => (i ? setTarget : setSource)(e.target.value)}>
                  <option value="">Choose a captain</option>
                  {captains.map((c) => (
                    <option key={c.playerKey} value={c.playerKey} disabled={c.playerKey === (i ? source : target)}>
                      {c.name} · {c.guildTag ?? "No guild"} · {c.battles} PBs
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button
              className="goldButton"
              disabled={busy || !from || !into || target === source}
              onClick={() => void manage(merge)}
            >
              Confirm merge…
            </button>
            <button className="outlineButton" disabled={busy} onClick={() => setMergeOpen(false)}>
              Cancel
            </button>
          </div>
          {from && into && (
            <p>
              {into.name} will have {from.battles + into.battles - overlap} distinct port battles. {overlap} shared battles count
              once.
            </p>
          )}
        </section>
      )}

      {backfill?.lastError && <p className={styles.error}>Last scan warning: {backfill.lastError}</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}

      {data?.summary && (
        <section className={styles.summaryGrid} aria-label="Rankings summary">
          <div className={styles.statCard}>
            <span>Battles Parsed</span>
            <b>{fmtNum(data.summary.battlesParsed)}</b>
          </div>
          <div className={styles.statCard}>
            <span>Captains Tracked</span>
            <b>{fmtNum(data.summary.playersTracked)}</b>
          </div>
          <div className={styles.statCard}>
            <span>Fleet Appearances</span>
            <b>{fmtNum(data.summary.totalAppearances)}</b>
          </div>
          <div className={styles.statCard}>
            <span>Total Damage</span>
            <b>{fmtDmg(data.summary.totalDamage)}</b>
          </div>
          <div className={styles.statCard}>
            <span>Total Kills</span>
            <b>{fmtNum(data.summary.totalKills)}</b>
          </div>
        </section>
      )}

      <div className={styles.tabsRow}>
        <div className={styles.pillGroup} role="group" aria-label="Side filter">
          {(
            [
              ["ALLY", "BOM & Allies"],
              ["ENEMY", "Enemies"],
              ["ALL", "All Captains"],
            ] as [Side, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={side === v ? "goldButton" : "outlineButton"}
              aria-pressed={side === v}
              onClick={() => setSide(v)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={styles.pillGroup} role="tablist" aria-label="Rankings breakdown">
          {VIEW_TABS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={tab === v}
              className={tab === v ? "goldButton" : "outlineButton"}
              onClick={() => setTab(v)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <section className={styles.filterBar} aria-label="Slice filters">
        <label>
          Ship
          <select value={ship} onChange={(e) => setShip(e.target.value)}>
            <option value="">All ships</option>
            {(facets.ships ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Ship Rate
          <select value={rate} onChange={(e) => setRate(e.target.value)}>
            <option value="">All rates</option>
            {(facets.rates ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {rateLabel(x.value)} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Port
          <select value={port} onChange={(e) => setPort(e.target.value)}>
            <option value="">All ports</option>
            {(facets.ports ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Battle Size
          <select value={size} onChange={(e) => setSize(e.target.value)}>
            <option value="">All sizes</option>
            {(facets.sizes ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          vs Enemy Guild
          <select value={enemyGuild} onChange={(e) => setEnemyGuild(e.target.value)}>
            <option value="">All enemy guilds</option>
            {(facets.enemyGuilds ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          vs Faction
          <select value={faction} onChange={(e) => setFaction(e.target.value)}>
            <option value="">All factions</option>
            {(facets.factions ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Battle Timer
          <select value={timer} onChange={(e) => setTimer(e.target.value)}>
            <option value="">All timers</option>
            {(facets.timers ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {String(x.value).padStart(2, "0")}:00 ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Guild Tag
          <select value={guild} onChange={(e) => setGuild(e.target.value)}>
            <option value="">All guilds</option>
            {(facets.guilds ?? []).map((x: any) => (
              <option key={x.value} value={x.value}>
                {x.value} ({x.count})
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="score">Rank points</option>
            <option value="attendance">Attendance</option>
            <option value="damage">Avg Damage</option>
            <option value="totalDamage">Total Damage</option>
            <option value="kills">Total Kills</option>
            <option value="kd">K/D Ratio</option>
            <option value="winRate">Win Rate</option>
            <option value="battles">Battles</option>
          </select>
        </label>
        {hasFilters && (
          <button type="button" className="outlineButton" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </section>

      {!data && !error ? (
        <p className={styles.muted}>Loading Rankings…</p>
      ) : tab === "players" ? (
        <section className={styles.tableCard}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Captain</th>
                  {isOfficer && <th>Rating</th>}
                  <th className={styles.num}>Points</th>
                  <th className={styles.num}>Score</th>
                  <th className={styles.num}>Battles</th>
                  <th className={styles.num}>Win %</th>
                  <th className={styles.num}>Avg Dmg</th>
                  <th className={styles.num}>Total Dmg</th>
                  <th className={styles.num}>K / D</th>
                  <th className={styles.num}>Admirals</th>
                  <th>Top Ship</th>
                  <th className={styles.num}>PBs · Ports · Timers</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={isOfficer ? 13 : 12} className={styles.muted}>
                      No rankings data matches these filters yet. Try clearing the filters or check for new AARs.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((p) => (
                    <tr key={`${p.side}-${p.playerKey}`}>
                      <td>{p.rank}</td>
                      <td>
                        <button type="button" className={styles.playerBtn} onClick={() => setSelectedPlayerKey(p.playerKey)}>
                          {p.guildTag && <small>[{p.guildTag}]</small>}
                          {stripDuplicateGuildPrefix(p.name, p.guildTag)}
                        </button>
                        {p.ignAliases?.length > 1 && <span className={styles.subLine}>IGN: {p.ignAliases.join(", ")}</span>}
                        {isOfficer && (
                          <select
                            aria-label={`Guild for ${p.name}`}
                            disabled={busy}
                            value={p.manualGuildTag ?? ""}
                            onChange={(e) => {
                              const guildTag = e.target.value || null;
                              void manage(async () => {
                                await api("/rankings/player-guild", {
                                  method: "PUT",
                                  body: JSON.stringify({ playerKey: p.playerKey, guildTag }),
                                });
                                await load();
                              });
                            }}
                          >
                            <option value="">Auto{!p.manualGuildTag && p.guildTag ? ` (${p.guildTag})` : ""}</option>
                            {data.guildOptions.map((tag: string) => (
                              <option key={tag}>{tag}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      {isOfficer && (
                        <td>
                          <span
                            className={styles.rating}
                            data-rating={p.rating ?? ""}
                            title={
                              p.rating
                                ? `${p.rating} (${p.ratingSource === "manual" ? "Manual officer override" : "Auto from AARs"})`
                                : "No rating yet"
                            }
                          >
                            {p.rating ?? "–"}
                          </span>
                          {p.ratingSource && (
                            <span
                              className={styles.sourceTag}
                              title={
                                p.ratingSource === "manual" ? "Manual officer override" : "Automatic rating from AAR scoreboards"
                              }
                            >
                              {p.ratingSource === "manual" ? "Manual" : "Auto"}
                            </span>
                          )}
                        </td>
                      )}
                      <td className={styles.num}>
                        <strong>{p.points.toFixed(2)}</strong>
                      </td>
                      <td className={styles.num}>{p.battles > 0 ? p.score.toFixed(1) : "—"}</td>
                      <td className={styles.num}>{p.battles}</td>
                      <td className={styles.num}>{p.winRate != null ? `${p.winRate}%` : "—"}</td>
                      <td className={styles.num}>{fmtDmg(p.avgDamage)}</td>
                      <td className={styles.num}>{fmtDmg(p.totalDamage)}</td>
                      <td className={styles.num}>
                        {p.totalKills} / {p.totalDeaths} ({p.kdRatio})
                      </td>
                      <td className={styles.num}>{p.fleetAdmirals}</td>
                      <td>{p.topShip ?? p.topRole ?? "—"}</td>
                      <td className={styles.num}>
                        {p.attendance.pbAttended} · {p.attendance.uniquePorts} · {p.attendance.uniqueTimers}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === "top10" ? (
        <div className={styles.top10Sections}>
          {(
            [
              [
                "highlights",
                "Top 10 — Hall of Fame",
                "Best marks across the selected side and filters",
                data?.top10?.highlights ?? [],
              ],
              [
                "lowlights",
                "Top 10 — Hall of Shame",
                "Rough numbers, heavy casualties, and tough streaks",
                data?.top10?.lowlights ?? [],
              ],
            ] as const
          ).map(([sectionKey, heading, sub, boards]) => (
            <section key={sectionKey} className={styles.top10Section} aria-label={heading}>
              <div className={styles.top10Head}>
                <div>
                  <h2>{heading}</h2>
                  <p>{sub}</p>
                </div>
              </div>
              <div className={styles.top10Grid}>
                {boards.map((board: any) => (
                  <article
                    key={board.key}
                    className={`${styles.top10Card} ${board.tone === "negative" ? styles.top10CardNegative : ""}`}
                  >
                    <header className={styles.top10CardHead}>
                      <strong>{board.title}</strong>
                      <small>{board.subtitle}</small>
                    </header>
                    {board.entries?.length ? (
                      <ol className={styles.top10List}>
                        {board.entries.map((entry: any) => (
                          <li key={`${board.key}-${entry.playerKey}`} className={styles.top10Row}>
                            <span className={styles.top10Rank}>#{entry.rank}</span>
                            <button
                              type="button"
                              className={styles.top10Player}
                              onClick={() => setSelectedPlayerKey(entry.playerKey)}
                            >
                              <span>
                                {entry.guildTag && <small>[{entry.guildTag}]</small>}
                                {stripDuplicateGuildPrefix(entry.name, entry.guildTag)}
                              </span>
                              <small className={styles.top10Sub}>{entry.subtext}</small>
                            </button>
                            <span className={styles.top10Metric}>{entry.displayValue}</span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className={styles.muted}>No qualifying records in this slice yet.</p>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : tab === "attendance" ? (
        <section className={styles.tableCard}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Captain</th>
                  <th className={styles.num}>PBs Attended</th>
                  <th className={styles.num}>Unique Ports</th>
                  <th className={styles.num}>Unique Timers</th>
                  <th>Ports Attended</th>
                  <th>Timers Attended</th>
                  <th>Last Battle</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={9} className={styles.muted}>
                      No attendance records match these filters yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((p, idx) => (
                    <tr key={`att-${p.playerKey}`}>
                      <td>{idx + 1}</td>
                      <td>
                        <button type="button" className={styles.playerBtn} onClick={() => setSelectedPlayerKey(p.playerKey)}>
                          {p.guildTag && <small>[{p.guildTag}]</small>}
                          {stripDuplicateGuildPrefix(p.name, p.guildTag)}
                        </button>
                      </td>
                      <td className={styles.num}>
                        <strong>{p.attendance.pbAttended}</strong>
                      </td>
                      <td className={styles.num}>{p.attendance.uniquePorts}</td>
                      <td className={styles.num}>{p.attendance.uniqueTimers}</td>
                      <td>
                        <div className={styles.chips}>
                          {(p.attendance.portsList ?? []).slice(0, 8).map((pn: string) => (
                            <span key={pn} className={styles.chip}>
                              {pn}
                            </span>
                          ))}
                          {(p.attendance.portsList ?? []).length > 8 && (
                            <span className={styles.chip}>+{p.attendance.portsList.length - 8}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className={styles.chips}>
                          {(p.attendance.timersList ?? []).map((hr: number) => (
                            <span key={hr} className={styles.chip}>
                              {String(hr).padStart(2, "0")}:00
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>{p.attendance.lastBattleAt ? fmt(p.attendance.lastBattleAt) : "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className={styles.splitGrid} aria-label={`${tab} breakdown`}>
          {(splits[tab] ?? []).length === 0 ? (
            <p className={styles.muted}>No data recorded for this breakdown yet.</p>
          ) : (
            (splits[tab] ?? []).map((g: any) => (
              <button
                key={g.key}
                type="button"
                className={styles.splitCard}
                onClick={() => applySplitFilter(tab, g.key)}
                title="Click to filter leaderboard to this slice"
              >
                <div className={styles.splitCardHead}>
                  <strong>
                    {tab === "rate" ? rateLabel(g.label) : tab === "timer" ? `${String(g.label).padStart(2, "0")}:00` : g.label}
                  </strong>
                  <span>
                    {g.battles} {g.battles === 1 ? "battle" : "battles"}
                  </span>
                </div>
                <div className={styles.splitStats}>
                  <div>
                    <small>Avg Damage</small>
                    <b>{fmtDmg(g.avgDamage)}</b>
                  </div>
                  <div>
                    <small>W / L</small>
                    <b>
                      {g.wins}W – {g.losses}L
                    </b>
                  </div>
                  <div>
                    <small>K / D ({g.kdRatio})</small>
                    <b>
                      {g.totalKills} / {g.totalDeaths}
                    </b>
                  </div>
                </div>
              </button>
            ))
          )}
        </section>
      )}

      {selectedPlayerKey && <PlayerDetailModal playerKey={selectedPlayerKey} onClose={() => setSelectedPlayerKey(null)} />}
    </div>
  );
}

function PlayerDetailModal({ playerKey, onClose }: { playerKey: string; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api(`/rankings/player/${encodeURIComponent(playerKey)}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [playerKey]);

  return (
    <div className="modalBackdrop">
      <section className={`panel ${styles.modalCard}`} role="dialog" aria-modal="true" aria-label="Captain battle dossier">
        <div className={styles.modalHead}>
          <div>
            <h2>{data?.name ?? "Loading captain…"}</h2>
            {data?.ignAliases?.length > 0 && <small className={styles.muted}>In-game names: {data.ignAliases.join(", ")}</small>}
          </div>
          <button type="button" className="outlineButton" onClick={onClose}>
            Close
          </button>
        </div>
        {error && <p className={styles.error}>{error}</p>}
        {data && (
          <>
            {data.officer && data.rating && (
              <div className={styles.chips}>
                <span className={styles.rating} data-rating={data.rating}>
                  {data.rating}
                </span>
                <span className={styles.chip}>
                  {data.ratingSource === "manual" ? "Manual Rating" : "Auto Rating"}
                  {data.autoScore != null ? ` (${data.autoScore.toFixed(1)})` : ""}
                </span>
              </div>
            )}
            <div className={styles.tableCard}>
              <div className={styles.tableScroll}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Port</th>
                      <th>Date</th>
                      <th>Size / Vs</th>
                      <th>Ship</th>
                      <th className={styles.num}>Rank</th>
                      <th className={styles.num}>Damage</th>
                      <th className={styles.num}>K / D</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.history ?? []).map((h: any) => (
                      <tr key={h.id}>
                        <td>
                          <Link href={`/dashboard/after-action-reports?battle=${h.battleId}`}>{h.portName}</Link>
                          {h.result && <span className={styles.subLine}>{h.result}</span>}
                        </td>
                        <td>{h.startsAt ? fmt(h.startsAt) : "—"}</td>
                        <td>
                          {h.battleSize ?? "—"}
                          {h.enemyGuild ? ` vs ${h.enemyGuild}` : ""}
                          {h.timerHour != null ? ` · ${String(h.timerHour).padStart(2, "0")}:00` : ""}
                        </td>
                        <td>{h.shipName ?? (h.shipRate ? rateLabel(h.shipRate) : "—")}</td>
                        <td className={styles.num}>
                          #{h.rankInSide}
                          {h.isFleetAdmiral ? " ★" : ""}
                        </td>
                        <td className={styles.num}>{fmtDmg(h.damage)}</td>
                        <td className={styles.num}>
                          {h.kills} / {h.deaths}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
