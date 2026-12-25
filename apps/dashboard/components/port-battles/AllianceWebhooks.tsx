"use client";
// Connects an allied guild's own Discord channel to the schedule through a webhook. One message, edited in place.
import { useEffect, useState } from "react";
import { emitToast } from "@/lib/dashboardQoL";
import { api } from "./helpers";
import styles from "./AllianceScheduling.module.css";

type Connection = { id: string; tag: string; name: string; status: string; error: string | null; lastSyncedAt: string | null };
const STATUS: Record<string, string> = {
  OK: "Up to date",
  PENDING: "Waiting for the first update",
  ERROR: "Retrying",
  DISCONNECTED: "Disconnected",
  PAUSED: "Paused",
};

export default function AllianceWebhooks({ tags, roleId }: { tags: string[]; roleId?: string }) {
  const endpoint = roleId ? `/api/internal/alliance/self/${roleId}/webhooks` : "/api/internal/wosb/alliance-webhooks";
  const request = (path = "", init?: RequestInit) => api(path, init, endpoint);
  const [rows, setRows] = useState<Connection[] | null>(null),
    [tag, setTag] = useState(tags.length === 1 ? tags[0] : ""),
    [url, setUrl] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  const load = () =>
    request("")
      .then((d) => setRows(d.connections))
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }
  if (!tags.length)
    return (
      <section className={styles.card} id={roleId ? `webhooks-${roleId}` : "allied-webhooks"}>
        <h2>Show the schedule in allied Discords</h2>
        <p className={styles.muted}>
          Tick <b>Ally</b> on a guild in the Guild Catalogue on Admin → Port Battles and save. Then you can paste that guild's channel webhook here.
        </p>
      </section>
    );
  return (
    <section className={styles.card} id={roleId ? `webhooks-${roleId}` : "allied-webhooks"}>
      <h2>Show the port battle schedule in your Discord</h2>
      <p className={styles.muted}>
        We post one message in the channel you choose and keep editing it as battles and signups change. It never pings anyone or posts again, unless someone
        deletes it.
      </p>
      <div className={styles.columns}>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            void run("add", async () => {
              const c: Connection = await request("", { method: "POST", body: JSON.stringify({ tag, url }) });
              setUrl("");
              emitToast(c.status === "OK" ? "Schedule posted in your channel." : (c.error ?? "Connected."), { tone: c.status === "OK" ? "success" : "error" });
            });
          }}
        >
          {!roleId && <label>
            Guild
            <select required value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">Choose a guild</option>
              {tags.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>}
          <label>
            Webhook URL
            <input
              required
              type="password"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/…"
            />
            <small>
              In your Discord channel, choose Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL. We store it encrypted and never show it again.
            </small>
          </label>
          <button className="goldButton" disabled={Boolean(busy) || !tag || !url.trim()}>
            {busy === "add" ? "Connecting…" : "Connect channel"}
          </button>
        </form>
        <div>
          {rows && !rows.length && <p className={styles.muted}>No channels are connected yet.</p>}
          <ul className={styles.list}>
            {(rows ?? []).map((c) => (
              <li key={c.id}>
                <div className={styles.battle}>
                  <span className={styles.tag}>{c.tag}</span>
                  <div>
                    <b>{c.name || "Webhook"}</b>
                    <span>{STATUS[c.status] ?? c.status}</span>
                    <small>{c.error ?? (c.lastSyncedAt ? `Last changed ${new Date(c.lastSyncedAt).toLocaleString()}` : "")}</small>
                  </div>
                </div>
                <div className={styles.rowActions}>
                  {c.status !== "DISCONNECTED" && (
                    <button type="button" className="outlineButton" disabled={Boolean(busy)} onClick={() => void run(c.id, () => request(`/${c.id}/sync`, { method: "POST" }))}>
                      {busy === c.id ? "Updating…" : "Update now"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="dangerAction"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      if (window.confirm(`Remove the schedule message from ${c.tag}'s channel and disconnect it?`))
                        void run(c.id + "x", () => request(`/${c.id}`, { method: "DELETE" }));
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
