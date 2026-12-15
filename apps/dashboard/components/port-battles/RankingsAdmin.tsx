"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { normalizePlayerGuildTag, stripDuplicateGuildPrefix } from "@bom/shared";
import { api } from "./helpers";
import RankingsBatchImport from "./RankingsBatchImport";
import styles from "./RankingsAdmin.module.css";

type AdminPlayer = {
  playerKey: string;
  discordUserId: string | null;
  name: string;
  discordName: string | null;
  username: string | null;
  ignAliases: string[];
  side: "ALLY" | "ENEMY";
  isBomMember: boolean;
  battles: number;
  detectedGuildTag: string | null;
  manualGuildTag: string | null;
  guildTag: string | null;
  rating: string | null;
  ratingSource: string | null;
  unlinked: boolean;
};

type FilterTab = "all" | "battles" | "allies" | "bom" | "missing" | "manual" | "enemies";

const CUSTOM_VALUE = "__CUSTOM__";

export default function RankingsAdmin() {
  const [section, setSection] = useState<"guilds" | "import">("guilds");
  const [players, setPlayers] = useState<AdminPlayer[] | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "import") setSection("import");
  }, []);
  const [allianceGuilds, setAllianceGuilds] = useState<string[]>([]);
  const [catalogueGuilds, setCatalogueGuilds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const [guildFilter, setGuildFilter] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [customDrafts, setCustomDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api("/rankings/admin-players");
      setPlayers(Array.isArray(res.players) ? res.players : []);
      setAllianceGuilds(Array.isArray(res.allianceGuilds) ? res.allianceGuilds : []);
      setCatalogueGuilds(Array.isArray(res.catalogueGuilds) ? res.catalogueGuilds : []);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load players.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveGuild(p: AdminPlayer, guildTag: string | null) {
    const cleaned = guildTag ? normalizePlayerGuildTag(guildTag) : null;
    if (guildTag && !cleaned) {
      setError("Enter a valid guild tag (letters, numbers, ., _, +, -).");
      return;
    }
    setSavingKey(p.playerKey);
    setError("");
    setNotice("");
    try {
      const res = await api("/rankings/player-guild", {
        method: "PUT",
        body: JSON.stringify({ playerKey: p.playerKey, guildTag: cleaned }),
      });
      const updatedTag: string | null = res.guildTag ?? null;
      setPlayers((prev) =>
        prev?.map((x) => {
          if (x.playerKey !== p.playerKey) return x;
          return {
            ...x,
            manualGuildTag: updatedTag,
            guildTag: updatedTag ?? x.detectedGuildTag ?? null,
          };
        }) ?? null,
      );
      if (updatedTag && !allianceGuilds.includes(updatedTag) && !catalogueGuilds.includes(updatedTag)) {
        setCatalogueGuilds((prev) => [...prev, updatedTag].sort((a, b) => a.localeCompare(b)));
      }
      setCustomDrafts((prev) => {
        if (!(p.playerKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[p.playerKey];
        return copy;
      });
      setNotice(
        updatedTag
          ? `Assigned [${updatedTag}] to ${stripDuplicateGuildPrefix(p.name, updatedTag)}.`
          : `Reset ${stripDuplicateGuildPrefix(p.name, p.detectedGuildTag)} back to automatic guild detection.`,
      );
    } catch (e: any) {
      setError(e?.message ?? "Failed to save player guild.");
    } finally {
      setSavingKey(null);
    }
  }

  const counts = useMemo(() => {
    if (!players) return null;
    return {
      all: players.length,
      battles: players.filter((p) => p.battles > 0).length,
      allies: players.filter((p) => p.side === "ALLY" && !p.isBomMember).length,
      bom: players.filter((p) => p.isBomMember || p.guildTag === "BOM").length,
      missing: players.filter((p) => !p.guildTag).length,
      manual: players.filter((p) => Boolean(p.manualGuildTag)).length,
      enemies: players.filter((p) => p.side === "ENEMY").length,
    };
  }, [players]);

  const representedGuilds = useMemo(() => {
    const set = new Set<string>();
    for (const p of players ?? []) if (p.guildTag) set.add(p.guildTag);
    return [...set].sort((a, b) => (a === "BOM" ? -1 : b === "BOM" ? 1 : a.localeCompare(b)));
  }, [players]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (players ?? []).filter((p) => {
      if (tab === "battles" && p.battles <= 0) return false;
      if (tab === "allies" && (p.side !== "ALLY" || p.isBomMember)) return false;
      if (tab === "bom" && !p.isBomMember && p.guildTag !== "BOM") return false;
      if (tab === "missing" && p.guildTag) return false;
      if (tab === "manual" && !p.manualGuildTag) return false;
      if (tab === "enemies" && p.side !== "ENEMY") return false;
      if (guildFilter === "__NONE__" && p.guildTag) return false;
      if (guildFilter && guildFilter !== "__NONE__" && p.guildTag !== guildFilter) return false;
      if (!q) return true;
      const hay = `${p.name} ${p.discordName ?? ""} ${p.username ?? ""} ${p.ignAliases.join(" ")} ${p.guildTag ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [players, query, tab, guildFilter]);

  return (
    <section className={`panel ${styles.wrap}`}>
      <header className={styles.head}>
        <div>
          <h2>Rankings — Player Guild Assignments</h2>
          <p>
            Manually set or override the guild tag for any tracked captain or Discord ally. OCR screenshots don&apos;t show allied
            guild tags, so assignments saved here apply across Rankings, Guild filters, Ratings Roster, and future battle scans.
          </p>
        </div>
        <div className={styles.headActions}>
          <Link href="/dashboard/rankings" className="outlineButton">
            Open Rankings
          </Link>
          <Link href="/dashboard/admin/port-battles#ratings" className="outlineButton">
            Letter Ratings Roster
          </Link>
        </div>
      </header>

      <div className={styles.modeTabs} role="tablist" aria-label="Rankings Admin Sections">
        <button
          type="button"
          role="tab"
          aria-selected={section === "guilds"}
          className={section === "guilds" ? "goldButton" : "outlineButton"}
          onClick={() => setSection("guilds")}
        >
          Player Guild Assignments
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "import"}
          className={section === "import" ? "goldButton" : "outlineButton"}
          onClick={() => setSection("import")}
        >
          Import Battle Screenshots (Batch)
        </button>
      </div>

      {section === "import" ? (
        <RankingsBatchImport
          allianceGuilds={allianceGuilds}
          catalogueGuilds={catalogueGuilds}
          onImported={load}
        />
      ) : (
        <>
          <div className={styles.toolbar}>
        <input
          type="search"
          className={styles.search}
          placeholder="Search captain, @username, IGN, or guild…"
          aria-label="Search captain, username, IGN, or guild"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className={styles.guildFilter}
          aria-label="Filter by guild"
          value={guildFilter}
          onChange={(e) => setGuildFilter(e.target.value)}
        >
          <option value="">All guilds</option>
          <option value="__NONE__">No guild assigned</option>
          {representedGuilds.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        {counts && (
          <div className={styles.tabs} role="group" aria-label="Player filter">
            {(
              [
                ["all", `Everyone · ${counts.all}`],
                ["battles", `In Rankings · ${counts.battles}`],
                ["allies", `Allies · ${counts.allies}`],
                ["bom", `BOM · ${counts.bom}`],
                ["missing", `Needs Guild · ${counts.missing}`],
                ["manual", `Manual Overrides · ${counts.manual}`],
                ["enemies", `Enemies · ${counts.enemies}`],
              ] as [FilterTab, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={tab === k ? "goldButton" : "outlineButton"}
                aria-pressed={tab === k}
                onClick={() => setTab(k)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      )}

      {!players ? (
        !error && <p className={styles.muted}>Loading captains…</p>
      ) : !shown.length ? (
        <p className={styles.muted}>No captains match these filters.</p>
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Captain</th>
                <th>Rating</th>
                <th className={styles.num}>PBs</th>
                <th>Detected</th>
                <th>Assigned Guild</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const isCustom = p.playerKey in customDrafts;
                const selectVal = isCustom
                  ? CUSTOM_VALUE
                  : p.manualGuildTag
                    ? p.manualGuildTag
                    : "";
                const inKnownSelectList =
                  !p.manualGuildTag ||
                  allianceGuilds.includes(p.manualGuildTag) ||
                  catalogueGuilds.includes(p.manualGuildTag);
                const busy = savingKey === p.playerKey;
                const cleanTitle = stripDuplicateGuildPrefix(p.name, p.guildTag);

                return (
                  <tr key={p.playerKey}>
                    <td>
                      <div className={styles.playerCell}>
                        <span className={styles.playerTitle}>
                          {p.guildTag && <span className={styles.guildChip}>[{p.guildTag}]</span>}
                          <strong>{cleanTitle}</strong>
                          {p.side === "ENEMY" && <span className={styles.enemyPill}>Enemy</span>}
                          {p.unlinked && <span className={styles.unlinkedPill}>Unlinked</span>}
                          {p.isBomMember && <span className={styles.bomPill}>BOM Role</span>}
                        </span>
                        <span className={styles.subLine}>
                          {p.username ? `@${p.username}` : p.side === "ENEMY" ? "Enemy captain" : "Not linked to Discord"}
                          {p.ignAliases.length > 0 ? ` · IGN: ${p.ignAliases.join(", ")}` : ""}
                        </span>
                      </div>
                    </td>
                    <td>
                      {p.rating ? (
                        <span className={styles.rating} data-rating={p.rating} title={p.ratingSource === "manual" ? "Manual override" : "Auto from AARs"}>
                          {p.rating}
                        </span>
                      ) : (
                        <span className={styles.muted}>—</span>
                      )}
                    </td>
                    <td className={styles.num}>{p.battles}</td>
                    <td>
                      {p.detectedGuildTag ? (
                        <span className={styles.detectedTag}>{p.detectedGuildTag}</span>
                      ) : (
                        <span className={styles.muted}>None</span>
                      )}
                    </td>
                    <td>
                      <div className={styles.guildControls}>
                        {isCustom ? (
                          <>
                            <input
                              type="text"
                              className={styles.customInput}
                              placeholder="TAG (e.g. FAT)"
                              aria-label={`Custom guild tag for ${cleanTitle}`}
                              maxLength={20}
                              value={customDrafts[p.playerKey] ?? ""}
                              onChange={(e) =>
                                setCustomDrafts((prev) => ({
                                  ...prev,
                                  [p.playerKey]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void saveGuild(p, customDrafts[p.playerKey] ?? "");
                                } else if (e.key === "Escape") {
                                  setCustomDrafts((prev) => {
                                    const copy = { ...prev };
                                    delete copy[p.playerKey];
                                    return copy;
                                  });
                                }
                              }}
                              disabled={busy}
                            />
                            <button
                              type="button"
                              className="goldButton"
                              disabled={busy || !normalizePlayerGuildTag(customDrafts[p.playerKey] ?? "")}
                              onClick={() => void saveGuild(p, customDrafts[p.playerKey] ?? "")}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="outlineButton"
                              disabled={busy}
                              onClick={() =>
                                setCustomDrafts((prev) => {
                                  const copy = { ...prev };
                                  delete copy[p.playerKey];
                                  return copy;
                                })
                              }
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <select
                              className={styles.guildSelect}
                              aria-label={`Guild assignment for ${cleanTitle}`}
                              value={selectVal}
                              disabled={busy}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === CUSTOM_VALUE) {
                                  setCustomDrafts((prev) => ({
                                    ...prev,
                                    [p.playerKey]: p.manualGuildTag ?? p.detectedGuildTag ?? "",
                                  }));
                                  return;
                                }
                                void saveGuild(p, val || null);
                              }}
                            >
                              <option value="">
                                Auto ({p.detectedGuildTag ?? "None"})
                              </option>
                              {!inKnownSelectList && p.manualGuildTag && (
                                <option value={p.manualGuildTag}>{p.manualGuildTag}</option>
                              )}
                              {allianceGuilds.length > 0 && (
                                <optgroup label="BOM Alliance">
                                  {allianceGuilds.map((g) => (
                                    <option key={`ally-${g}`} value={g}>
                                      {g}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              {catalogueGuilds.length > 0 && (
                                <optgroup label="Other Guilds">
                                  {catalogueGuilds.map((g) => (
                                    <option key={`cat-${g}`} value={g}>
                                      {g}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <option value={CUSTOM_VALUE}>Custom tag…</option>
                            </select>
                            {p.manualGuildTag && (
                              <>
                                <span className={styles.manualBadge}>Manual</span>
                                <button
                                  type="button"
                                  className={styles.resetBtn}
                                  disabled={busy}
                                  onClick={() => void saveGuild(p, null)}
                                >
                                  Reset
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
        </>
      )}
    </section>
  );
}
