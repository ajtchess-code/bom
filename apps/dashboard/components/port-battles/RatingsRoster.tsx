"use client";
// Every BOM member and ally in one list, to set Ratings outside a battle. Click a rating to move it one step down
// (S+ → S → … → F-, then round to S+); right-click clears it. Changes save after a short pause and show live on
// every officer's port battle board.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./helpers";
import styles from "./RatingsRoster.module.css";

const RATINGS = ["S+", "S", "A", "B", "C", "D", "F", "F-"];
type Player = { playerKey: string; name: string; username: string | null; guild: string; side: "BOM" | "ALLY" | "GUEST"; rating: string | null; source?: string | null; manualAnchored?: boolean; autoScore?: number | null; autoBattles?: number };
type Show = "all" | "BOM" | "ALLY" | "unrated";

export default function RatingsRoster() {
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const pending = useRef<Record<string, any>>({});

  const load = () =>
    api("/player-ratings/roster")
      .then((d) => {
        const list: Player[] = d.players;
        // Keep a rating that is still waiting to save.
        for (const p of list) if (pending.current[p.playerKey]) p.rating = pending.current[p.playerKey].value || null;
        setPlayers(list);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
    // Other officers' changes arrive through the same live feed as the port battle board.
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/internal/wosb-events");
      es.onmessage = (ev) => {
        try {
          if (JSON.parse(ev.data).kind === "ratings") void load();
        } catch {}
      };
    } catch {}
    return () => es?.close();
  }, []);

  function setRating(p: Player, rating: string, resetToAuto = false) {
    setPlayers((list) => list?.map((x) => (x.playerKey === p.playerKey ? { ...x, rating: rating || null, source: resetToAuto ? "auto" : rating ? "manual" : null } : x)) ?? null);
    clearTimeout(pending.current[p.playerKey]?.timer);
    const timer = setTimeout(async () => {
      try {
        await api("/player-ratings", { method: "PUT", body: JSON.stringify(resetToAuto ? { playerKey: p.playerKey, resetToAuto: true } : { playerKey: p.playerKey, rating: rating || null }) });
        if (resetToAuto) void load();
      } catch (e: any) {
        setError(e.message);
      } finally {
        if (pending.current[p.playerKey]?.timer === timer) delete pending.current[p.playerKey];
      }
    }, 400);
    pending.current[p.playerKey] = { value: rating, timer };
  }
  const next = (r: string | null) => (r ? RATINGS[(RATINGS.indexOf(r) + 1) % RATINGS.length] : RATINGS[0]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (players ?? []).filter(
      (p) =>
        (!q || `${p.name} ${p.username ?? ""} ${p.guild}`.toLowerCase().includes(q)) &&
        (show === "all" || (show === "unrated" ? !p.rating : show === "BOM" ? p.side === "BOM" : p.side === "ALLY")),
    );
  }, [players, query, show]);
  // Grouped by guild tag, BOM first.
  const groups = useMemo(() => {
    const m = new Map<string, Player[]>();
    for (const p of shown) m.set(p.guild, [...(m.get(p.guild) ?? []), p]);
    return [...m].sort(([a], [b]) => (a === "BOM" ? -1 : b === "BOM" ? 1 : a === "GUEST" ? 1 : b === "GUEST" ? -1 : a.localeCompare(b)));
  }, [shown]);
  const counts = players && {
    all: players.length,
    BOM: players.filter((p) => p.side === "BOM").length,
    ALLY: players.filter((p) => p.side === "ALLY").length,
    unrated: players.filter((p) => !p.rating).length,
  };

  return (
    <section className={`panel ${styles.roster}`} id="ratings">
      <div className={styles.head}>
        <div>
          <h2>Ratings</h2>
          <p>Every BOM member and ally. Click a rating to adjust it manually (future OCR battle reports can still adjust it); right-click to clear. Only Port Battle Officers see Ratings.</p>
        </div>
        <input type="search" className={styles.search} placeholder="Find a captain or guild" aria-label="Find a captain or guild" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {counts && (
        <div className={styles.filters} role="group" aria-label="Show">
          {(
            [
              ["all", `Everyone · ${counts.all}`],
              ["BOM", `BOM · ${counts.BOM}`],
              ["ALLY", `Allies · ${counts.ALLY}`],
              ["unrated", `No rating yet · ${counts.unrated}`],
            ] as [Show, string][]
          ).map(([v, label]) => (
            <button key={v} type="button" className={show === v ? "goldButton" : "outlineButton"} aria-pressed={show === v} onClick={() => setShow(v)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!players ? (
        !error && <p className={styles.muted}>Loading members…</p>
      ) : !shown.length ? (
        <p className={styles.muted}>Nobody matches.</p>
      ) : (
        groups.map(([guild, list]) => (
          <div key={guild} className={styles.group}>
            <div className={styles.divider}>
              <span>{guild === "GUEST" ? "Guests" : guild === "ALLY" ? "Allies (no tag)" : guild}</span>
              <b>{list.length}</b>
            </div>
            <ul className={styles.list}>
              {list.map((p) => (
                <li key={p.playerKey}>
                  <button
                    type="button"
                    className={styles.rating}
                    data-rating={p.rating ?? ""}
                    aria-label={`Rating for ${p.name}: ${p.rating ?? "none"}. Click for the next one down; right-click to clear.`}
                    title={
                      p.rating
                        ? `${p.source === "auto" ? "Auto from AARs" : p.source === "manual" ? "Manual override" : "Rating"}${p.autoBattles ? ` · ${p.autoBattles} battles (${p.autoScore ?? ""} pts)` : ""} — click for ${next(p.rating)}, right-click to clear`
                        : "Click to rate S+"
                    }
                    onClick={() => setRating(p, next(p.rating))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (p.rating) setRating(p, "");
                    }}
                  >
                    {p.rating ?? "–"}
                  </button>
                  <span className={styles.name}>
                    {p.name}
                    {p.username && p.username !== p.name && <small>@{p.username}</small>}
                    {p.source === "auto" && <small className={styles.badge}>Auto</small>}
                    {(p.source === "manual" || p.manualAnchored) && (p.autoBattles ?? 0) > 0 && (
                      <button type="button" className={styles.resetAuto} title="Revert to auto-calculated AAR rating" onClick={() => setRating(p, "", true)}>
                        Reset auto
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
