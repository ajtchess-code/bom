"use client";
// Admin → Diagnostics: the channel for each kind of alert, and the nightly backups.
import { useState } from "react";
import { ALERT_KINDS, type AlertKind } from "@bom/shared";
import s from "./AlertsAdmin.module.css";

type Run = { finished_at: string; ok: boolean; bytes: number | null; tables: number | null; rows: number | null; offsite: boolean; error: string | null };
type Data = { channels: Partial<Record<AlertKind, string | null>>; backups: { enabled: boolean; offsite: boolean; ownKey: boolean; recent: Run[] } };
type Channel = { id: string; name: string };

export default function AlertsAdmin({ initial, channels }: { initial: Data; channels: Channel[] }) {
  const [chosen, setChosen] = useState(initial.channels), [busy, setBusy] = useState<AlertKind | null>(null);
  const [notes, setNotes] = useState<Partial<Record<AlertKind, { ok: boolean; text: string }>>>({});
  const { backups } = initial;

  async function send(kind: AlertKind, path: string, method: string, body: unknown, done: string) {
    setBusy(kind);
    let note = { ok: true, text: done };
    try {
      const r = await fetch(`/api/internal/admin/alerts/${kind}${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) note = { ok: false, text: (await r.json().catch(() => ({}))).message ?? "That did not work. Try again." };
    } catch {
      note = { ok: false, text: "The dashboard could not be reached. Try again." };
    }
    setNotes((n) => ({ ...n, [kind]: note }));
    setBusy(null);
    return note.ok;
  }
  async function choose(kind: AlertKind, channelId: string | null) {
    const before = chosen[kind] ?? null;
    setChosen((c) => ({ ...c, [kind]: channelId }));
    if (!(await send(kind, "", "PUT", { channelId }, channelId ? "Saved." : "Saved. These alerts are off."))) setChosen((c) => ({ ...c, [kind]: before }));
  }

  return (
    <>
      <section className="panel">
        <div className="panelHead">
          <div>
            <h3>Alerts</h3>
            <span>The bot posts its own problems in the channels you choose</span>
          </div>
        </div>
        <div className={s.list}>
          {ALERT_KINDS.map(({ kind, label, about }) => {
            const id = chosen[kind] ?? "", note = notes[kind];
            return (
              <div key={kind} className={s.row}>
                <div>
                  <b id={`alert-${kind}`}>{label}</b>
                  <small>{about}</small>
                </div>
                <select aria-labelledby={`alert-${kind}`} value={id} disabled={busy === kind} onChange={(e) => void choose(kind, e.target.value || null)}>
                  <option value="">Off</option>
                  {id && !channels.some((c) => c.id === id) && <option value={id}>Channel {id}</option>}
                  {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                </select>
                <button type="button" className="outlineButton" disabled={!id || busy === kind} onClick={() => void send(kind, "/test", "POST", {}, "Test message sent.")}>Send test</button>
                {note && <p role="status" className={note.ok ? s.ok : s.problem}>{note.text}</p>}
              </div>
            );
          })}
        </div>
      </section>
      <section className="panel">
        <div className="panelHead">
          <div>
            <h3>Backups</h3>
            <span>{backups.enabled ? "The database is copied every night, encrypted" : "Turned off with BACKUP_ENABLED"}</span>
          </div>
        </div>
        {!backups.offsite && <p className={s.advice}>Backups are only on the bot&apos;s own host. If that host is lost, they are lost too. Set the BACKUP_S3 settings to also keep them in a second storage.</p>}
        {!backups.ownKey && <p className={s.advice}>Set BACKUP_KEY and keep a copy of it outside the host. Without the key, nobody can open a backup.</p>}
        {backups.recent.length ? (
          <div className={s.scroll}>
            <table className={s.runs}>
              <thead><tr><th>Finished</th><th>Result</th><th>Size</th><th>Rows</th><th>Second copy</th></tr></thead>
              <tbody>
                {backups.recent.map((r) => (
                  <tr key={r.finished_at}>
                    <td suppressHydrationWarning>{new Date(r.finished_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</td>
                    <td className={r.ok ? s.ok : s.problem}>{r.ok ? "Saved and checked" : (r.error ?? "Failed")}</td>
                    <td>{r.bytes == null ? "" : `${(r.bytes / 1e6).toFixed(1)} MB`}</td>
                    <td>{r.rows == null ? "" : r.rows.toLocaleString("en-US")}</td>
                    <td>{r.offsite ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={s.advice}>No backup yet. The first one starts about 10 minutes after the bot does.</p>
        )}
      </section>
    </>
  );
}
