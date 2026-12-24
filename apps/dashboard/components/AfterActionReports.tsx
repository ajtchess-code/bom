"use client";
// Every After Action Report in one place. Each report has a link to share, a link to its Discord
// post, and (for Port Battle Officers) a button to send a copy to any channel. Opening one shows the full report;
// officers get the editor there.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, fmt, rateLabel } from "./port-battles/helpers";
import PBReportEditor from "./PBReportEditor";
import BattleScoreboard from "./BattleScoreboard";
import styles from "./AfterActionReports.module.css";

type Report = {
  id: string;
  port: string;
  attacker: string;
  defender: string;
  startsAt: string;
  rate: number;
  teamSize: number;
  result: string | null;
  summary: string;
  written: boolean;
  images: number;
  fleet: number;
  cover: string | null;
  post: { channelId: string; messageId: string; at: string } | null;
  postError: string | null;
  pending: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
};
type Channel = { id: string; name: string; category: string | null };
const RESULT: Record<string, string> = { WIN: "Victory", LOSS: "Defeat", DRAW: "Draw", UNKNOWN: "Closed · No AAR" };
type Show = "all" | "WIN" | "LOSS" | "DRAW" | "unwritten" | "archive";

const reportLink = (id: string) => `${typeof window === "undefined" ? "" : window.location.origin}/dashboard/after-action-reports?battle=${id}`;
const discordLink = (guildId: string, p: { channelId: string; messageId: string }) => `https://discord.com/channels/${guildId}/${p.channelId}/${p.messageId}`;

export default function AfterActionReports({ manager }: { manager: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const open = params.get("battle");
  const [data, setData] = useState<{ officer: boolean; administrator: boolean; guildId: string; reports: Report[] } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [sending, setSending] = useState<Report | null>(null);
  const [notice, setNotice] = useState("");
  const [archive, setArchive] = useState<Report[] | null>(null);

  const load = useCallback(
    () =>
      api("/aar-reports")
        .then((d) => {
          setData(d);
          setError("");
        })
        .catch((e) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // Deleted reports are only fetched when an administrator looks at them.
  const loadArchive = () =>
    api("/aar-reports?archived=1")
      .then((d) => setArchive(d.reports))
      .catch((e) => setError(e.message));
  async function restore(r: Report) {
    setError("");
    try {
      await api(`/aar-reports/${r.id}/restore`, { method: "POST", body: JSON.stringify({}) });
      setNotice(`The ${r.port} report is back.`);
      await Promise.all([load(), loadArchive()]);
    } catch (e: any) {
      setError(e.message);
    }
  }

  const officer = Boolean(data?.officer ?? manager);
  const reports = show === "archive" ? (archive ?? []) : (data?.reports ?? []);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reports.filter(
      (r) =>
        (!q || `${r.port} ${r.attacker} ${r.defender}`.toLowerCase().includes(q)) &&
        (show === "archive" ? true : show === "all" ? r.written : show === "unwritten" ? !r.written : r.written && r.result === show),
    );
  }, [reports, query, show]);
  const count = (s: Show) => (data?.reports ?? []).filter((r) => (s === "all" ? r.written : s === "unwritten" ? !r.written : r.written && r.result === s)).length;

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(reportLink(id));
      setNotice("Link copied.");
    } catch {
      setNotice(reportLink(id));
    }
  }
  async function closeWithoutScreenshots(r: Report) {
    if (
      !window.confirm(
        `Close out ${r.port} without screenshots? It will be removed from the Discord pending list without posting an empty AAR to alliance chat.`,
      )
    )
      return;
    setError("");
    try {
      await api(`/port-battles/${r.id}/aar/close-without-screenshots`, { method: "POST", body: JSON.stringify({}) });
      await load();
      setNotice(`Closed out ${r.port} without screenshots.`);
    } catch (e: any) {
      setError(e.message);
    }
  }

  if (open)
    return (
      <div className={styles.page}>
        <ReportView
          id={open}
          onBack={() => {
            router.push("/dashboard/after-action-reports");
            void load();
          }}
          onCopy={() => void copy(open)}
          onSend={(r) => setSending(r)}
          onDeleted={(port) => {
            router.push("/dashboard/after-action-reports");
            setNotice(`The ${port} report was deleted. It can be restored for a year under Deleted.`);
            void load();
          }}
          notice={notice}
        />
        {sending && <SendDialog report={sending} onClose={() => setSending(null)} onSent={(m) => { setSending(null); setNotice(m); }} />}
      </div>
    );

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>After Action Reports</h1>
          <p>Every report, newest first. Open one to read it in full{officer ? ", edit it, or send it to a channel" : ""}.</p>
        </div>
        <input type="search" className={styles.search} placeholder="Find a port or guild" aria-label="Find a port or guild" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      <div className={styles.filters} role="group" aria-label="Show">
        {(
          [
            ["all", "All reports"],
            ["WIN", "Victories"],
            ["LOSS", "Defeats"],
            ["DRAW", "Draws"],
            ...(officer ? [["unwritten", "Not written yet"]] : []),
          ] as [Show, string][]
        ).map(([v, label]) => (
          <button key={v} type="button" className={show === v ? "goldButton" : "outlineButton"} aria-pressed={show === v} onClick={() => setShow(v)}>
            {label} · {count(v)}
          </button>
        ))}
        {data?.administrator && (
          <button
            type="button"
            className={show === "archive" ? "goldButton" : "outlineButton"}
            aria-pressed={show === "archive"}
            onClick={() => {
              setShow("archive");
              void loadArchive();
            }}
          >
            Deleted
          </button>
        )}
      </div>
      {show === "archive" && <p className={styles.muted}>Deleted reports stay here for a year, then they are gone for good.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {(!data || (show === "archive" && !archive)) && !error ? (
        <p className={styles.muted}>Loading reports…</p>
      ) : !shown.length ? (
        <p className={styles.empty}>
          {show === "archive" ? "No deleted reports." : show === "unwritten" ? "Every finished battle has a report." : reports.some((r) => r.written) ? "No reports match." : "No reports yet. Officers write one from Manage Battle / AAR after a battle."}
        </p>
      ) : (
        <ul className={styles.grid}>
          {shown.map((r) => (
            <li key={r.id} className={styles.card} data-result={r.written ? r.result ?? "" : "unwritten"}>
              <Link href={`/dashboard/after-action-reports?battle=${r.id}`} className={styles.cover} aria-label={`Open the ${r.port} report`}>
                {r.cover ? <img src={r.cover} alt="" loading="lazy" /> : <span className={styles.noCover}>{r.port.slice(0, 1)}</span>}
                <span className={styles.result}>{r.written ? RESULT[r.result ?? ""] ?? r.result : "No report yet"}</span>
              </Link>
              <div className={styles.body}>
                <h2>
                  <Link href={`/dashboard/after-action-reports?battle=${r.id}`}>{r.port}</Link>
                </h2>
                <p className={styles.meta}>
                  {r.attacker} vs {r.defender} · {rateLabel(r.rate)} · {r.teamSize}v{r.teamSize}
                </p>
                <p className={styles.meta}>{fmt(r.startsAt)}</p>
                {r.summary && <p className={styles.summary}>{r.summary}</p>}
                <p className={styles.facts}>
                  {r.fleet} captains{r.images ? `, ${r.images} screenshot${r.images === 1 ? "" : "s"}` : ""}
                  {r.written && (r.post ? (r.pending ? ", Discord post updating" : "") : r.postError ? ", not posted" : r.pending ? ", posting to Discord" : "")}
                </p>
              </div>
              {show === "archive" ? (
                <div className={styles.actions}>
                  <span className={styles.meta}>
                    Deleted {r.deletedAt ? fmt(r.deletedAt) : ""}
                    {r.deletedBy ? ` by ${r.deletedBy}` : ""}
                  </span>
                  <button type="button" className="goldButton" onClick={() => void restore(r)}>
                    Restore
                  </button>
                </div>
              ) : (
              <div className={styles.actions}>
                <button type="button" className="outlineButton" onClick={() => void copy(r.id)}>
                  Copy link
                </button>
                {r.post && data && (
                  <a className="outlineButton" href={discordLink(data.guildId, r.post)} target="_blank" rel="noreferrer">
                    View in Discord
                  </a>
                )}
                {officer && r.written && (
                  <button type="button" className="outlineButton" onClick={() => setSending(r)}>
                    Send to channel
                  </button>
                )}
                {officer && !r.written && (
                  <>
                    <Link className="goldButton" href={`/dashboard/after-action-reports?battle=${r.id}`}>
                      Write report
                    </Link>
                    <button type="button" className="outlineButton" onClick={() => void closeWithoutScreenshots(r)}>
                      No screenshots
                    </button>
                  </>
                )}
              </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {sending && <SendDialog report={sending} onClose={() => setSending(null)} onSent={(m) => { setSending(null); setNotice(m); }} />}
    </div>
  );
}

function ReportView({ id, onBack, onCopy, onSend, onDeleted, notice }: { id: string; onBack: () => void; onCopy: () => void; onSend: (r: Report) => void; onDeleted: (port: string) => void; notice: string }) {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api(`/port-battles/${id}/aar`)
        .then(setD)
        .catch((e) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    setD(null);
    setError("");
    void load();
  }, [load]);
  const b = d?.battle,
    rv = d?.review,
    deleted = b?.status === "DELETED";
  async function archiveReport(restore: boolean) {
    if (!restore && !window.confirm(`Delete the ${b.port_name} report? It also leaves the rankings. You can restore it for a year. Its post in Discord stays.`)) return;
    setError("");
    try {
      await api(`/aar-reports/${id}${restore ? "/restore" : ""}`, restore ? { method: "POST", body: JSON.stringify({}) } : { method: "DELETE" });
      if (restore) await load();
      else onDeleted(b.port_name);
    } catch (e: any) {
      setError(e.message);
    }
  }
  const asReport = (): Report => ({ id, port: b.port_name, attacker: b.attacker, defender: b.defender, startsAt: b.starts_at, rate: b.rate, teamSize: b.team_size, result: rv?.result ?? null, summary: "", written: Boolean(rv?.submitted), images: d.images.length, fleet: d.fleet.length, cover: null, post: null, postError: null, pending: false });

  return (
    <article className={styles.report}>
      <button type="button" className={`outlineButton ${styles.back}`} onClick={onBack}>
        All reports
      </button>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!d ? (
        !error && <p className={styles.muted}>Loading the report…</p>
      ) : (
        <>
          <header className={styles.reportHead} data-result={rv?.submitted ? rv.result : "unwritten"}>
            <div>
              <span className={styles.result}>{rv?.submitted ? RESULT[rv.result] ?? rv.result : "No report yet"}</span>
              <h1>Battle of {b.port_name}</h1>
              <p className={styles.meta}>
                {b.attacker} vs {b.defender} · {rateLabel(b.rate)} · {b.team_size}v{b.team_size} · {fmt(b.starts_at)}
              </p>
            </div>
            <div className={styles.actions}>
              <button type="button" className="outlineButton" onClick={onCopy}>
                Copy link
              </button>
              {rv?.messageId && rv?.channelId && (
                <a className="outlineButton" href={discordLink(d.guildId, { channelId: rv.channelId, messageId: rv.messageId })} target="_blank" rel="noreferrer">
                  View in Discord
                </a>
              )}
              {d.officer && rv?.submitted && !deleted && (
                <button type="button" className="goldButton" onClick={() => onSend(asReport())}>
                  Send to channel
                </button>
              )}
              {d.administrator && (deleted || rv?.submitted || b.status === "FINISHED") && (
                <button type="button" className={deleted ? "goldButton" : "dangerGhost"} onClick={() => void archiveReport(deleted)}>
                  {deleted ? "Restore" : "Delete"}
                </button>
              )}
            </div>
          </header>
          {deleted && <p className={styles.error}>This report was deleted {fmt(b.deleted_at)}. Only administrators can see it.</p>}
          {notice && <p role="status" className={styles.notice}>{notice}</p>}
          {d.officer && d.sends?.length > 0 && (
            <ul className={styles.sends} aria-label="Copies sent to other channels">
              {d.sends.map((x: any, i: number) => (
                <li key={i}>
                  {x.messageId ? (
                    <a href={discordLink(d.guildId, { channelId: x.channelId, messageId: x.messageId })} target="_blank" rel="noreferrer">
                      Copy sent {fmt(x.sentAt)}
                    </a>
                  ) : x.error ? (
                    <span className={styles.error}>A copy couldn't be sent: {x.error}</span>
                  ) : (
                    <span>A copy is on its way.</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {d.officer && !deleted ? (
            <section className={`panel ${styles.editor}`}>
              <PBReportEditor battleId={id} onChanged={() => void load()} />
            </section>
          ) : (
            <>
              {rv?.notes?.trim() && <p className={styles.notes}>{rv.notes}</p>}
              {d.images.length > 0 && (
                <div className={styles.shots}>
                  {d.images.map((img: any, i: number) => (
                    <a key={img.id} href={img.url} target="_blank" rel="noreferrer">
                      <img src={img.url} alt={`Screenshot ${i + 1} of the battle of ${b.port_name}`} loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
              <section>
                <h2 className={styles.fleetHead}>Fleet · {d.fleet.length}</h2>
                <ul className={styles.fleet}>
                  {d.fleet.map((s: any) => (
                    <li key={s.signupId}>
                      <span>{s.name}</span>
                      <small>
                        {s.role ?? "Not placed"}
                        {s.horn ? " · Horn" : ""}
                        {s.flare ? " · Gold flare" : ""}
                        {s.lateMinutes ? ` · ${s.lateMinutes}m late` : ""}
                      </small>
                    </li>
                  ))}
                </ul>
              </section>
              <BattleScoreboard battleId={id} />
            </>
          )}
        </>
      )}
    </article>
  );
}

function SendDialog({ report, onClose, onSent }: { report: Report; onClose: () => void; onSent: (msg: string) => void }) {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channel, setChannel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/aar-channels")
      .then((d) => setChannels(d.channels))
      .catch((e) => setError(e.message));
  }, []);
  const groups = useMemo(() => {
    const m = new Map<string, Channel[]>();
    for (const c of channels ?? []) m.set(c.category ?? "", [...(m.get(c.category ?? "") ?? []), c]);
    return [...m];
  }, [channels]);
  return (
    <div className="modalBackdrop">
      <form
        className="panel pbModal"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const r = await api(`/port-battles/${report.id}/aar/send`, { method: "POST", body: JSON.stringify({ channelId: channel }) });
            onSent(`The ${report.port} report is on its way to #${r.channel?.name ?? "the channel"}.`);
          } catch (err: any) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <h2>Send the {report.port} report</h2>
        <p>The bot posts a copy of the report, with its screenshots and fleet, in the channel you choose. The alliance-chat post stays as it is.</p>
        <label>
          Channel
          <select required value={channel} disabled={!channels || busy} onChange={(e) => setChannel(e.target.value)}>
            <option value="">{channels ? "Choose a channel" : "Loading channels…"}</option>
            {groups.map(([cat, list]) =>
              cat ? (
                <optgroup key={cat} label={cat}>
                  {list.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </optgroup>
              ) : (
                list.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))
              ),
            )}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          <button className="goldButton" disabled={busy || !channel}>
            Send report
          </button>
          <button type="button" className="outlineButton" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
