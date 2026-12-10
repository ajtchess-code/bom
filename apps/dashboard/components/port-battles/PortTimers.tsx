"use client";
// Port Timers: every port with its owner, daily battle hour, protection and liberated guilds, with live countdowns.
// Officers edit a port in place: owner, battle hour, start or clear protection, and mark a guild liberated (10 days).
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, gameSelectionFromIso, gameSelectionToIso, shiftedLocalDate } from "./helpers";
import BattleHourButtons from "../BattleHourButtons";
import styles from "./PortTimers.module.css";

type Liberation = { id: string; tag: string; liberatedAt: string; expiresAt: string };
type Port = {
  key: string;
  name: string;
  rate: number;
  size: number;
  ownerTag: string | null;
  windowHour: number | null;
  protectionUntil: string | null;
  protectionUsed: boolean;
  notes: string;
  liberations: Liberation[];
};
type Filter =
  "all" | "today" | "upcoming" | "defToday" | "defUpcoming" | "protected" | "available" | "liberated";
type Sort = "name" | "alliance" | "next";

const rate = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"} rate`;
const pad = (n: number) => String(n).padStart(2, "0");
/** "3d 4h 12m" — days, hours and minutes left; minutes alone under an hour. */
function left(ms: number) {
  if (ms <= 0) return "ended";
  const m = Math.floor(ms / 60000),
    d = Math.floor(m / 1440),
    h = Math.floor((m % 1440) / 60),
    mm = m % 60;
  return d ? `${d}d ${h}h ${mm}m` : h ? `${h}h ${mm}m` : `${Math.max(1, mm)}m`;
}

export default function PortTimers({
  initial,
  officer,
  guilds,
  alliance,
  gameTimeOffsetMinutes,
}: {
  initial: { ports: Port[]; liberationDays: number };
  officer: boolean;
  guilds: string[];
  /** BOM plus the guilds marked allied in Admin › Port Battles. */
  alliance: string[];
  gameTimeOffsetMinutes: number;
}) {
  const [ports, setPorts] = useState<Port[]>(initial.ports);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSortState] = useState<Sort>(() => {
    try {
      const v = localStorage.getItem("bom:port-timers:sort");
      return v === "alliance" || v === "next" ? v : "name";
    } catch {
      return "name";
    }
  });
  const setSort = (v: Sort) => {
    setSortState(v);
    try {
      localStorage.setItem("bom:port-timers:sort", v);
    } catch {}
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");

  // Countdowns tick every 20 seconds; the list itself refreshes every minute so other officers' changes show up.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 20_000);
    const reload = setInterval(
      () =>
        void api("/port-timers")
          .then((d) => setPorts(d.ports))
          .catch(() => {}),
      60_000,
    );
    return () => {
      clearInterval(tick);
      clearInterval(reload);
    };
  }, []);

  /** Next time the port's daily battle hour comes round after `from` (now by default), in the viewer's own time. */
  const nextWindow = (hour: number, from = now) => {
    for (let day = -1; day <= 35; day++) {
      const at = new Date(gameSelectionToIso(shiftedLocalDate(day), hour, gameTimeOffsetMinutes)).getTime();
      if (at > from) return at;
    }
    return null;
  };
  const ours = new Set(alliance.map((t) => t.toUpperCase()));
  const side = (p: Port) =>
    !p.ownerTag
      ? "unknown"
      : p.ownerTag.toUpperCase() === "BOM"
        ? "bom"
        : ours.has(p.ownerTag.toUpperCase())
          ? "ally"
          : "other";
  /**
   * When BOM can next attack the port: its next battle hour once protection has ended and once any liberation that
   * bars BOM from it has run out. Null when the battle hour isn't recorded.
   */
  // defense: the next window an enemy could attack a port we or our allies hold. BOM's own liberation timers don't
  // stop other guilds, so only protection pushes it back.
  const attackWindow = (p: Port, defense = false) => {
    if (p.windowHour == null) return null;
    let from = now,
      reason = "";
    if (p.protectionUntil && new Date(p.protectionUntil).getTime() > from) {
      from = new Date(p.protectionUntil).getTime();
      reason = "after protection";
    }
    const barred = defense
      ? null
      : p.liberations.find((l) => l.tag.toUpperCase() === "BOM" && new Date(l.expiresAt).getTime() > now);
    if (barred && new Date(barred.expiresAt).getTime() > from) {
      from = new Date(barred.expiresAt).getTime();
      reason = "after BOM's liberation";
    }
    const at = nextWindow(p.windowHour, from);
    return at ? { at, reason } : null;
  };
  // The in-game day ends at the next in-game midnight. "Today" = targets whose next window comes before then, so a port
  // still on protection past its window today, or whose window has already gone by, waits for a later day.
  const endOfGameDay = useMemo(() => {
    const today = gameSelectionFromIso(new Date(now), gameTimeOffsetMinutes).date;
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return new Date(gameSelectionToIso(d.toISOString().slice(0, 10), 0, gameTimeOffsetMinutes)).getTime();
  }, [now, gameTimeOffsetMinutes]);
  const target = (p: Port) => side(p) !== "bom" && side(p) !== "ally";
  const upcoming = (p: Port) => target(p) && attackWindow(p) != null;
  const today = (p: Port) => target(p) && (attackWindow(p)?.at ?? Infinity) < endOfGameDay;
  const ourPort = (p: Port) => side(p) === "bom" || side(p) === "ally";
  const defUpcoming = (p: Port) => ourPort(p) && attackWindow(p, true) != null;
  const defToday = (p: Port) => ourPort(p) && (attackWindow(p, true)?.at ?? Infinity) < endOfGameDay;
  const timed =
    filter === "today" || filter === "upcoming" || filter === "defToday" || filter === "defUpcoming";
  const windowAt = (p: Port) =>
    attackWindow(p, filter === "defToday" || filter === "defUpcoming")?.at ?? Infinity;
  const protectedNow = (p: Port) => Boolean(p.protectionUntil && new Date(p.protectionUntil).getTime() > now);
  const liberatedNow = (p: Port) => p.liberations.filter((l) => new Date(l.expiresAt).getTime() > now);

  const shown = useMemo(
    () =>
      ports
        .filter((p) => `${p.name} ${p.ownerTag ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
        .filter((p) =>
          filter === "today"
            ? today(p)
            : filter === "upcoming"
              ? upcoming(p)
              : filter === "defToday"
                ? defToday(p)
                : filter === "defUpcoming"
                  ? defUpcoming(p)
                  : filter === "protected"
                    ? protectedNow(p)
                    : filter === "available"
                      ? !protectedNow(p) && !p.protectionUsed
                      : filter === "liberated"
                        ? liberatedNow(p).length > 0
                        : true,
        )
        .sort((a, b) => {
          // The attack and defense window views always run soonest first.
          if (timed) return windowAt(a) - windowAt(b) || a.name.localeCompare(b.name);
          if (sort === "alliance") {
            const order = { bom: 0, ally: 1, other: 2, unknown: 3 };
            return (
              order[side(a)] - order[side(b)] ||
              String(a.ownerTag ?? "").localeCompare(String(b.ownerTag ?? "")) ||
              a.name.localeCompare(b.name)
            );
          }
          if (sort === "next") {
            // Targets first, soonest window first; ports we or our allies hold, and unknown hours, at the end.
            const rank = (p: Port) => (side(p) === "bom" || side(p) === "ally" ? 2 : attackWindow(p) ? 0 : 1);
            return (
              rank(a) - rank(b) ||
              (attackWindow(a)?.at ?? Infinity) - (attackWindow(b)?.at ?? Infinity) ||
              a.name.localeCompare(b.name)
            );
          }
          return a.name.localeCompare(b.name);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ports, filter, query, now, sort, endOfGameDay],
  );
  /** Group headings for the alliance sort, and for the targets / ours split in the next-window sort. */
  const groupOf = (p: Port) =>
    timed
      ? windowAt(p) < endOfGameDay
        ? "Today (in-game)"
        : "Later days"
      : sort === "alliance"
        ? {
            bom: "Held by BOM",
            ally: "Held by our allies",
            other: "Held by other guilds",
            unknown: "Owner not recorded",
          }[side(p)]
        : sort === "next"
          ? side(p) === "bom" || side(p) === "ally"
            ? "Held by BOM and allies"
            : attackWindow(p)
              ? "Next attack windows"
              : "Battle hour not recorded"
          : null;
  const counts = {
    today: ports.filter(today).length,
    upcoming: ports.filter(upcoming).length,
    defToday: ports.filter(defToday).length,
    defUpcoming: ports.filter(defUpcoming).length,
    protected: ports.filter(protectedNow).length,
    available: ports.filter((p) => !protectedNow(p) && !p.protectionUsed).length,
    liberated: ports.filter((p) => liberatedNow(p).length).length,
  };

  async function change(key: string, fn: () => Promise<any>) {
    setError("");
    try {
      const r = await fn();
      if (r?.port) setPorts((list) => list.map((p) => (p.key === key ? r.port : p)));
      else setPorts((await api("/port-timers")).ports);
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <div className={styles.timers}>
      <header className={styles.head}>
        <div>
          <h1>Port Timers</h1>
          <p>Who holds each port, when it can be fought, and which guilds can't attack it yet.</p>
        </div>
        <input
          type="search"
          className={styles.search}
          placeholder="Find a port or guild"
          aria-label="Find a port or guild"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      <div className={styles.toolbar}>
        <label className={styles.sort}>
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="name">Port name</option>
            <option value="alliance">Our alliance first</option>
            <option value="next">Next attack window</option>
          </select>
        </label>
        <nav className={styles.filters} aria-label="Filter ports">
          {(
            [
              ["all", `All ports · ${ports.length}`],
              ["today", `Attack today · ${counts.today}`],
              ["upcoming", `Attacks today + future · ${counts.upcoming}`],
              ["defToday", `Defense today · ${counts.defToday}`],
              ["defUpcoming", `Defense today + future · ${counts.defUpcoming}`],
              ["protected", `On protection · ${counts.protected}`],
              ["available", `Protection available · ${counts.available}`],
              ["liberated", `Liberations running · ${counts.liberated}`],
            ] as [Filter, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              className={styles.filter}
              aria-pressed={filter === v}
              onClick={() => setFilter(v)}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ol className={styles.list}>
        {shown.map((p, index) => {
          const group = groupOf(p),
            newGroup = group && (index === 0 || groupOf(shown[index - 1]) !== group),
            // Our ports show when they can next be attacked (after protection); targets show when we can attack.
            attack = side(p) === "bom" || side(p) === "ally" ? attackWindow(p, true) : attackWindow(p);
          const prot = protectedNow(p),
            libs = liberatedNow(p),
            next = p.windowHour == null ? null : nextWindow(p.windowHour),
            open = editing === p.key;
          return (
            <Fragment key={p.key}>
              {newGroup && (
                <li className={styles.groupHead} aria-hidden>
                  {group}
                </li>
              )}
              <li className={styles.port} data-open={open || undefined}>
                <div className={styles.row}>
                  <div className={styles.name}>
                    <strong>{p.name}</strong>
                    <small>
                      {rate(p.rate)} · {p.size}v{p.size}
                    </small>
                  </div>
                  <div className={styles.cell}>
                    <span className={styles.label}>Owner</span>
                    <span className={styles.owner}>{p.ownerTag ?? "Unknown"}</span>
                  </div>
                  <div className={styles.cell}>
                    <span className={styles.label}>Battle Time · In-Game</span>
                    {p.windowHour == null ? (
                      <span className={styles.muted}>Not set</span>
                    ) : (
                      <span>
                        {pad(p.windowHour)}:00 in-game
                        {next && (
                          <small>
                            {new Date(next).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{" "}
                            your time · in {left(next - now)}
                          </small>
                        )}
                        {attack && (attack.reason || attack.at !== next) && (
                          <small className={styles.attack}>
                            Next attack{" "}
                            {new Date(attack.at).toLocaleString([], {
                              weekday: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}{" "}
                            · in {left(attack.at - now)} ({attack.reason})
                          </small>
                        )}
                      </span>
                    )}
                  </div>
                  <div className={styles.cell}>
                    <span className={styles.label}>Protection</span>
                    {prot ? (
                      <span
                        className={styles.chip}
                        data-tone="protected"
                        title={new Date(p.protectionUntil!).toLocaleString()}
                      >
                        Protected · {left(new Date(p.protectionUntil!).getTime() - now)} left
                      </span>
                    ) : p.protectionUsed ? (
                      <span className={styles.chip} data-tone="used">
                        Protection used
                      </span>
                    ) : (
                      <span className={styles.chip} data-tone="available">
                        Protection available
                      </span>
                    )}
                  </div>
                  <div className={styles.cell}>
                    <span className={styles.label}>Liberated</span>
                    {libs.length ? (
                      <span className={styles.libs}>
                        {libs.map((l) => (
                          <span
                            key={l.id}
                            className={styles.chip}
                            data-tone="liberated"
                            title={`Liberated ${new Date(l.liberatedAt).toLocaleString()} · can attack again ${new Date(l.expiresAt).toLocaleString()}`}
                          >
                            {l.tag} · {left(new Date(l.expiresAt).getTime() - now)}
                            {officer && open && (
                              <button
                                type="button"
                                aria-label={`Remove ${l.tag}'s liberation`}
                                onClick={() =>
                                  void change(p.key, () =>
                                    api(`/port-timers/${p.key}/liberations/${l.id}`, { method: "DELETE" }),
                                  )
                                }
                              >
                                ✕
                              </button>
                            )}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className={styles.muted}>None</span>
                    )}
                  </div>
                  {officer && (
                    <button
                      className={`outlineButton ${styles.edit}`}
                      aria-expanded={open}
                      onClick={() => setEditing(open ? null : p.key)}
                    >
                      {open ? "Done" : "Edit"}
                    </button>
                  )}
                </div>
                {p.notes && !open && <p className={styles.notes}>{p.notes}</p>}
                {officer && open && (
                  <PortEditor
                    port={p}
                    guilds={guilds}
                    protectedNow={prot}
                    days={initial.liberationDays}
                    onSave={(body) =>
                      change(p.key, () =>
                        api(`/port-timers/${p.key}`, { method: "PUT", body: JSON.stringify(body) }),
                      )
                    }
                    onLiberate={(tag) =>
                      change(p.key, () =>
                        api(`/port-timers/${p.key}/liberations`, {
                          method: "POST",
                          body: JSON.stringify({ tag }),
                        }),
                      )
                    }
                  />
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {!shown.length && (
        <p className={styles.muted}>
          {filter === "today" && !query
            ? "No target ports can be attacked before the in-game day ends. Try Attacks today + future."
            : filter === "upcoming" && !query
              ? "No target ports have a battle hour recorded yet."
              : filter === "defToday" && !query
                ? "None of our or our allies' ports can be attacked before the in-game day ends."
                : filter === "defUpcoming" && !query
                  ? "None of our or our allies' ports have a battle hour recorded yet."
                  : "No ports match."}
        </p>
      )}
      <datalist id="pt-guilds">
        {guilds.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
    </div>
  );
}

function PortEditor({
  port,
  guilds,
  protectedNow,
  days,
  onSave,
  onLiberate,
}: {
  port: Port;
  guilds: string[];
  protectedNow: boolean;
  days: number;
  onSave: (body: any) => Promise<void>;
  onLiberate: (tag: string) => Promise<void>;
}) {
  const [owner, setOwner] = useState(port.ownerTag ?? "");
  const [hour, setHour] = useState(port.windowHour == null ? "" : String(port.windowHour));
  const [notes, setNotes] = useState(port.notes);
  const [prot, setProt] = useState({ days: "", hours: "", minutes: "" });
  const [freed, setFreed] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const protectionSet = Number(prot.days) > 0 || Number(prot.hours) > 0 || Number(prot.minutes) > 0;
  return (
    <div className={styles.editor}>
      <form
        className={styles.group}
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => onSave({ ownerTag: owner, windowHour: hour === "" ? null : Number(hour), notes }));
        }}
      >
        <h3>Port</h3>
        <label>
          Owner
          <input
            list="pt-guilds"
            value={owner}
            maxLength={12}
            placeholder="Guild tag"
            onChange={(e) => setOwner(e.target.value.toUpperCase())}
          />
        </label>
        <div className={styles.wide}>
          <span className={styles.fieldLabel}>Battle Time · In-Game</span>
          <BattleHourButtons
            label="Battle Time · In-Game"
            value={hour === "" ? null : Number(hour)}
            onChange={(h) => setHour(String(h))}
            allowOtherHours
          />
          <small className={styles.hint}>
            Choose the hour exactly as it appears in-game, the same as when scheduling a battle. BOM applies
            the clock offset and shows everyone their own time.
            {hour !== "" && (
              <>
                {" "}
                <button type="button" className={styles.clear} onClick={() => setHour("")}>
                  Clear
                </button>
              </>
            )}
          </small>
        </div>
        <label className={styles.wide}>
          Notes
          <input
            value={notes}
            maxLength={500}
            placeholder="Optional"
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <button className="goldButton" disabled={busy}>
          Save port
        </button>
        {owner && owner !== (port.ownerTag ?? "") && (
          <small className={styles.hint}>A new owner starts with protection available again.</small>
        )}
      </form>

      <form
        className={styles.group}
        onSubmit={(e) => {
          e.preventDefault();
          if (protectionSet)
            void run(async () => {
              await onSave({
                protection: {
                  days: Number(prot.days) || 0,
                  hours: Number(prot.hours) || 0,
                  minutes: Number(prot.minutes) || 0,
                },
              });
              setProt({ days: "", hours: "", minutes: "" });
            });
        }}
      >
        <h3>Protection</h3>
        <div className={styles.dhm}>
          {(["days", "hours", "minutes"] as const).map((k) => (
            <label key={k}>
              {k[0].toUpperCase() + k.slice(1)} left
              <input
                type="number"
                min={0}
                max={k === "days" ? 30 : k === "hours" ? 23 : 59}
                inputMode="numeric"
                value={prot[k]}
                onChange={(e) => setProt((v) => ({ ...v, [k]: e.target.value }))}
              />
            </label>
          ))}
        </div>
        <div className={styles.actions}>
          <button className="goldButton" disabled={busy || !protectionSet}>
            {protectedNow ? "Update protection" : "Start protection"}
          </button>
          {protectedNow && (
            <button
              className="outlineButton"
              type="button"
              disabled={busy}
              onClick={() => void run(() => onSave({ protection: null }))}
            >
              End protection
            </button>
          )}
        </div>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={port.protectionUsed}
            disabled={busy}
            onChange={(e) => void run(() => onSave({ protectionUsed: e.target.checked }))}
          />
          The owner has used its protection
        </label>
      </form>

      <form
        className={styles.group}
        onSubmit={(e) => {
          e.preventDefault();
          if (freed.trim())
            void run(async () => {
              await onLiberate(freed);
              setFreed("");
            });
        }}
      >
        <h3>Liberation</h3>
        <label>
          Guild liberated from {port.name}
          <input
            list="pt-guilds"
            value={freed}
            maxLength={12}
            placeholder="Guild tag"
            onChange={(e) => setFreed(e.target.value.toUpperCase())}
          />
        </label>
        <button className="goldButton" disabled={busy || !freed.trim()}>
          Mark liberated · {days} days
        </button>
        <small className={styles.hint}>Marking a guild again restarts its {days} days.</small>
      </form>
    </div>
  );
}
