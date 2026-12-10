"use client";
// Port Timers: every port with its owner, daily battle hour, protection and liberated guilds, with live countdowns.
// Officers edit a port in place: owner, battle hour, start or clear protection, and mark a guild liberated (10 days).
import { useEffect, useMemo, useState } from "react";
import { api, gameSelectionToIso, shiftedLocalDate } from "./helpers";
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
type Filter = "all" | "protected" | "available" | "liberated";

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
  gameTimeOffsetMinutes,
}: {
  initial: { ports: Port[]; liberationDays: number };
  officer: boolean;
  guilds: string[];
  gameTimeOffsetMinutes: number;
}) {
  const [ports, setPorts] = useState<Port[]>(initial.ports);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");

  // Countdowns tick every 20 seconds; the list itself refreshes every minute so other officers' changes show up.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 20_000);
    const reload = setInterval(() => void api("/port-timers").then((d) => setPorts(d.ports)).catch(() => {}), 60_000);
    return () => {
      clearInterval(tick);
      clearInterval(reload);
    };
  }, []);

  /** Next time the port's daily battle hour comes round, in the viewer's own time. */
  const nextWindow = (hour: number) => {
    for (const day of [0, 1]) {
      const at = new Date(gameSelectionToIso(shiftedLocalDate(day), hour, gameTimeOffsetMinutes)).getTime();
      if (at > now) return at;
    }
    return null;
  };
  const protectedNow = (p: Port) => Boolean(p.protectionUntil && new Date(p.protectionUntil).getTime() > now);
  const liberatedNow = (p: Port) => p.liberations.filter((l) => new Date(l.expiresAt).getTime() > now);

  const shown = useMemo(
    () =>
      ports
        .filter((p) => `${p.name} ${p.ownerTag ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))
        .filter((p) =>
          filter === "protected"
            ? protectedNow(p)
            : filter === "available"
              ? !protectedNow(p) && !p.protectionUsed
              : filter === "liberated"
                ? liberatedNow(p).length > 0
                : true,
        ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ports, filter, query, now],
  );
  const counts = {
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
      <nav className={styles.filters} aria-label="Filter ports">
        {(
          [
            ["all", `All ports · ${ports.length}`],
            ["protected", `On protection · ${counts.protected}`],
            ["available", `Protection available · ${counts.available}`],
            ["liberated", `Liberations running · ${counts.liberated}`],
          ] as [Filter, string][]
        ).map(([v, label]) => (
          <button key={v} className={styles.filter} aria-pressed={filter === v} onClick={() => setFilter(v)}>
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ol className={styles.list}>
        {shown.map((p) => {
          const prot = protectedNow(p),
            libs = liberatedNow(p),
            next = p.windowHour == null ? null : nextWindow(p.windowHour),
            open = editing === p.key;
          return (
            <li key={p.key} className={styles.port} data-open={open || undefined}>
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
                  <span className={styles.label}>Battle hour</span>
                  {p.windowHour == null ? (
                    <span className={styles.muted}>Not set</span>
                  ) : (
                    <span>
                      {pad(p.windowHour)}:00 game time
                      {next && (
                        <small>
                          {new Date(next).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your time · in{" "}
                          {left(next - now)}
                        </small>
                      )}
                    </span>
                  )}
                </div>
                <div className={styles.cell}>
                  <span className={styles.label}>Protection</span>
                  {prot ? (
                    <span className={styles.chip} data-tone="protected" title={new Date(p.protectionUntil!).toLocaleString()}>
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
                                void change(p.key, () => api(`/port-timers/${p.key}/liberations/${l.id}`, { method: "DELETE" }))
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
                  <button className={styles.edit} aria-expanded={open} onClick={() => setEditing(open ? null : p.key)}>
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
                  onSave={(body) => change(p.key, () => api(`/port-timers/${p.key}`, { method: "PUT", body: JSON.stringify(body) }))}
                  onLiberate={(tag) =>
                    change(p.key, () => api(`/port-timers/${p.key}/liberations`, { method: "POST", body: JSON.stringify({ tag }) }))
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
      {!shown.length && <p className={styles.muted}>No ports match.</p>}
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
          <input list="pt-guilds" value={owner} maxLength={12} placeholder="Guild tag" onChange={(e) => setOwner(e.target.value.toUpperCase())} />
        </label>
        <label>
          Battle hour (game time)
          <select value={hour} onChange={(e) => setHour(e.target.value)}>
            <option value="">Not set</option>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {pad(h)}:00
              </option>
            ))}
          </select>
        </label>
        <label className={styles.wide}>
          Notes
          <input value={notes} maxLength={500} placeholder="Optional" onChange={(e) => setNotes(e.target.value)} />
        </label>
        <button disabled={busy}>Save port</button>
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
              await onSave({ protection: { days: Number(prot.days) || 0, hours: Number(prot.hours) || 0, minutes: Number(prot.minutes) || 0 } });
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
          <button disabled={busy || !protectionSet}>{protectedNow ? "Update protection" : "Start protection"}</button>
          {protectedNow && (
            <button type="button" disabled={busy} onClick={() => void run(() => onSave({ protection: null }))}>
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
          <input list="pt-guilds" value={freed} maxLength={12} placeholder="Guild tag" onChange={(e) => setFreed(e.target.value.toUpperCase())} />
        </label>
        <button disabled={busy || !freed.trim()}>Mark liberated · {days} days</button>
        <small className={styles.hint}>Marking a guild again restarts its {days} days.</small>
      </form>
    </div>
  );
}
