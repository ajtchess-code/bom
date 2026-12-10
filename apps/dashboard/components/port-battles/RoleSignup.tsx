"use client";
// Sign up by role, for one battle or several at once. Each open battle gets its own row: tick it to join, pick up to
// three roles in order of preference, and say whether you're attending, running late, on standby or tensioning.
// Horn and Gold Flare are asked once and apply to every battle you join.
import { useEffect, useState } from "react";
import { PB_ROLES } from "@bom/shared";
import { api, fmt, rateLabel } from "./helpers";
import styles from "../PortBattlesModern.module.css";

type Entry = { join: boolean; was: boolean; roles: string[]; status: string; late: number };
const STATUS = [
  ["ATTENDING", "Attending"],
  ["LATE", "Running late"],
  ["WAITLIST", "Standby"],
  ["TENSIONING", "Tensioning (not in the battle)"],
] as const;

export function RoleSignup({
  battles,
  focusId,
  viewerId,
  viewerName,
  onClose,
  onDone,
}: {
  battles: any[];
  focusId: string;
  viewerId: string;
  viewerName: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const open = battles.filter((x) => x.status === "OPEN");
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [horn, setHorn] = useState(false);
  const [flare, setFlare] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Start from what you already signed up for, so the pop-up doubles as "edit my signups".
  useEffect(() => {
    let live = true;
    void Promise.all(open.map((x) => api(`/port-battles/${x.id}`).catch(() => null))).then((details) => {
      if (!live) return;
      const next: Record<string, Entry> = {};
      let h = false,
        f = false;
      open.forEach((x, i) => {
        const mine = (details[i]?.signups ?? []).find((s: any) => s.user_id === viewerId);
        const roles = (mine?.ships ?? []).filter((r: string) => (PB_ROLES as readonly string[]).includes(r));
        if (mine?.horn_capable) h = true;
        if ((mine?.flare_capabilities ?? []).includes("Gold Flare")) f = true;
        next[x.id] = {
          join: Boolean(mine) || x.id === focusId,
          was: Boolean(mine),
          roles: roles.length ? roles : [""],
          status: mine?.signup_status ?? "ATTENDING",
          late: Number(mine?.late_minutes || 10),
        };
      });
      setEntries(next);
      setHorn(h);
      setFlare(f);
      setLoading(false);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (id: string, patch: Partial<Entry>) => setEntries((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  const setRole = (id: string, i: number, role: string) => {
    const roles = [...entries[id].roles];
    roles[i] = role;
    // Keep each role once; an emptied pick drops the ones after it up a place.
    const clean = roles.filter((r, j) => r && roles.indexOf(r) === j);
    set(id, { roles: clean.length ? clean : [""] });
  };

  async function save() {
    setError("");
    const chosen = open.filter((x) => entries[x.id]?.join);
    const missing = chosen.find((x) => entries[x.id].status !== "TENSIONING" && !entries[x.id].roles.filter(Boolean).length);
    if (missing) return setError(`Choose at least one role for ${missing.port_name}.`);
    setSaving(true);
    const done: string[] = [],
      left: string[] = [],
      failed: string[] = [];
    for (const x of open) {
      const e = entries[x.id];
      if (!e) continue;
      try {
        if (e.join) {
          await api(`/port-battles/${x.id}/signup`, {
            method: "POST",
            body: JSON.stringify({
              roles: e.roles.filter(Boolean),
              status: e.status,
              lateMinutes: e.status === "LATE" ? e.late : 0,
              hornCapable: horn,
              hornPreferred: false,
              flareCapabilities: flare ? ["Gold Flare"] : [],
              displayName: viewerName,
            }),
          });
          done.push(x.port_name);
        } else if (e.was) {
          await api(`/port-battles/${x.id}/signup`, { method: "DELETE" });
          left.push(x.port_name);
        }
      } catch (err: any) {
        failed.push(`${x.port_name}: ${err.message}`);
      }
    }
    setSaving(false);
    if (failed.length) return setError(failed.join(" · "));
    onDone(
      [done.length ? `Signed up for ${done.join(", ")}.` : "", left.length ? `Left ${left.join(", ")}.` : ""]
        .filter(Boolean)
        .join(" ") || "No changes.",
    );
  }

  return (
    <div className="modalBackdrop">
      <form
        className={`panel pbModal ${styles.roleSignup}`}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="panelHead">
          <h2>{open.length > 1 ? "Sign up for port battles" : `Sign up for ${open[0]?.port_name ?? "this battle"}`}</h2>
          <button type="button" className="dangerGhost pbDismiss" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <p className={styles.roleIntro}>
          Pick up to three roles for each battle, best first. Officers place you in one of them.
        </p>
        {loading ? (
          <p>Loading your signups…</p>
        ) : (
          <ol className={styles.roleBattles}>
            {open.map((x) => {
              const e = entries[x.id];
              if (!e) return null;
              const needsRoles = e.status !== "TENSIONING";
              return (
                <li key={x.id} data-joined={e.join || undefined}>
                  <label className={styles.roleJoin}>
                    <input type="checkbox" checked={e.join} onChange={(ev) => set(x.id, { join: ev.target.checked })} />
                    <span>
                      <strong>{x.port_name}</strong>
                      <small>
                        {rateLabel(x.rate)} · {fmt(x.starts_at)}
                        {e.was && !e.join ? " · you'll leave this battle" : e.was ? " · signed up" : ""}
                      </small>
                    </span>
                  </label>
                  {e.join && (
                    <div className={styles.roleFields}>
                      {needsRoles &&
                        [0, 1, 2].map((i) =>
                          i <= e.roles.length && (i === 0 || e.roles[i - 1]) ? (
                            <label key={i}>
                              <span>{i === 0 ? "Role" : i === 1 ? "Second choice" : "Third choice"}</span>
                              <select
                                required={i === 0}
                                value={e.roles[i] ?? ""}
                                onChange={(ev) => setRole(x.id, i, ev.target.value)}
                              >
                                <option value="">{i === 0 ? "Choose a role" : "None"}</option>
                                {PB_ROLES.filter((r) => r === e.roles[i] || !e.roles.includes(r)).map((r) => (
                                  <option key={r}>{r}</option>
                                ))}
                              </select>
                            </label>
                          ) : null,
                        )}
                      <label>
                        <span>Status</span>
                        <select value={e.status} onChange={(ev) => set(x.id, { status: ev.target.value })}>
                          {STATUS.map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </label>
                      {e.status === "LATE" && (
                        <label>
                          <span>Minutes late</span>
                          <input
                            type="number"
                            min={5}
                            max={60}
                            value={e.late}
                            onChange={(ev) => set(x.id, { late: Number(ev.target.value) })}
                          />
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <fieldset className={styles.roleDuties}>
          <legend>For every battle you join</legend>
          <label>
            <input type="checkbox" checked={horn} onChange={(e) => setHorn(e.target.checked)} /> I can play Horn
          </label>
          <label>
            <input type="checkbox" checked={flare} onChange={(e) => setFlare(e.target.checked)} /> I can carry the Gold
            Flare
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className={styles.roleActions}>
          <button disabled={saving || loading}>{saving ? "Saving…" : "Save signups"}</button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
