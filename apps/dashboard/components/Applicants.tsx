"use client";
// Every application and its conversation, for recruiters. Read only: applications are handled in Discord.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import styles from "./Applicants.module.css";

type Row = { id: string; captain_name: string | null; member_name: string | null; game_rank: number | null; status: string; submitted_at: string | null; closed_at: string | null; decided_by: string | null; ticket_channel_id: string | null };
type Message = { id: string; at: string; author: { id?: string; name?: string; bot: boolean }; text: string; files: { name: string; url: string }[] };
const OPEN = ["RECRUITER_REVIEW", "INTERVIEW", "VERIFICATION", "WAITING_ON_APPLICANT", "TRIAL", "FINAL_REVIEW", "ON_HOLD"];
const WORD: Record<string, string> = { ACCEPTED: "Accepted", DECLINED: "Declined", WITHDRAWN: "Withdrawn", CLOSED: "Closed" };
const statusOf = (s: string) => WORD[s] ?? "Open";
const LANGUAGE: Record<string, string> = { en: "English", ko: "Korean", ru: "Russian", es: "Spanish", zh: "Chinese", fr: "French", de: "German" };
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString(undefined, { dateStyle: "medium" }) : "");
const time = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function Applicants({ guildId, applications }: { guildId: string; applications: Row[] }) {
  const open = useSearchParams().get("application");
  const [query, setQuery] = useState(""),
    [show, setShow] = useState("");
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const a of applications) out[statusOf(a.status)] = (out[statusOf(a.status)] ?? 0) + 1;
    return out;
  }, [applications]);
  if (open) return <Application key={open} id={open} />;
  const q = query.trim().toLowerCase();
  const shown = applications.filter((a) => (!show || statusOf(a.status) === show) && (!q || `${a.captain_name ?? ""} ${a.member_name ?? ""} ${a.decided_by ?? ""}`.toLowerCase().includes(q)));
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>Recruitment</h1>
          <p>Everyone who has applied, with the full conversation. Applications are handled in Discord.</p>
        </div>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an applicant" aria-label="Find an applicant" />
      </header>
      <div className={styles.filters} role="group" aria-label="Show">
        {["", "Open", "Accepted", "Declined", "Withdrawn", "Closed"]
          .filter((s) => !s || counts[s])
          .map((s) => (
            <button key={s} type="button" className={show === s ? "goldButton" : "outlineButton"} aria-pressed={show === s} onClick={() => setShow(s)}>
              {s || "All"} · {s ? counts[s] : applications.length}
            </button>
          ))}
      </div>
      {shown.length ? (
        <ul className={styles.list}>
          {shown.map((a) => (
            <li key={a.id}>
              <Link href={`/dashboard/recruitment?application=${a.id}`}>
                <span>
                  <b>{a.captain_name || a.member_name || "Applicant"}</b>
                  <small>
                    {[a.member_name !== a.captain_name && a.member_name, a.game_rank && `Rank ${a.game_rank}`, a.submitted_at && `Applied ${day(a.submitted_at)}`].filter(Boolean).join(" · ")}
                  </small>
                </span>
                <small className={styles.decided}>{a.closed_at ? `${day(a.closed_at)}${a.decided_by ? ` by ${a.decided_by}` : ""}` : ""}</small>
                <em data-status={statusOf(a.status)}>{statusOf(a.status)}</em>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.quiet}>{applications.length ? "Nobody matches." : "Nobody has applied yet."}</p>
      )}
    </div>
  );
}

function Application({ id }: { id: string }) {
  const [d, setD] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/internal/recruitment/applications/${encodeURIComponent(id)}/transcript`, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw Error(body.message ?? "This application could not be loaded. Try again.");
        setD(body);
      })
      .catch((e) => setError(e.message));
  }, [id]);
  const a = d?.application,
    isOpen = a && OPEN.includes(a.status);
  const answers: [string, string][] = a
    ? ([
        ["Why BOM?", a.why_bom],
        ["Port Battle and PvP experience", a.pb_experience],
        ["Earlier guilds", a.previous_guilds],
        ["Expected activity", a.activity_expectation],
        ["When they play", a.timezone],
        ["Anything else", a.extra],
      ].filter(([, v]) => v) as [string, string][])
    : [];
  return (
    <div className={styles.page}>
      <Link href="/dashboard/recruitment" className={`outlineButton ${styles.back}`}>
        All applicants
      </Link>
      {error && <p role="alert">{error}</p>}
      {!d && !error && <p className={styles.quiet}>Loading the conversation…</p>}
      {a && (
        <>
          <header className={styles.head}>
            <div>
              <h1>{a.captain_name || "Applicant"}</h1>
              <p>{[a.game_rank && `Rank ${a.game_rank}`, a.submitted_at && `Applied ${day(a.submitted_at)}`, `In ${LANGUAGE[a.language] ?? a.language}`, a.closed_at && `${statusOf(a.status)} ${day(a.closed_at)}`].filter(Boolean).join(" · ")}</p>
            </div>
            <span className={styles.end}>
              <em data-status={statusOf(a.status)}>{statusOf(a.status)}</em>
              {isOpen && a.ticket_channel_id && (
                <a className="goldButton" href={`https://discord.com/channels/${d.guildId}/${a.ticket_channel_id}`} target="_blank" rel="noreferrer">
                  Open in Discord
                </a>
              )}
            </span>
          </header>
          {a.decision_reason && <p className={styles.reason}>{a.decision_reason}</p>}
          <div className={styles.columns}>
            <section className={styles.chat}>
              <h2>Conversation</h2>
              {d.problem && <p role="alert">{d.problem}</p>}
              {(d.messages as Message[]).map((m, i, all) => {
                const follows = i > 0 && all[i - 1].author.id === m.author.id && Date.parse(m.at) - Date.parse(all[i - 1].at) < 420_000;
                return (
                  <article key={m.id} data-mine={m.author.id === a.user_id || undefined}>
                    {!follows && (
                      <header>
                        <b>{m.author.name ?? "Unknown"}</b>
                        {m.author.id === a.user_id && <i>Applicant</i>}
                        {m.author.bot && <i>Bot</i>}
                        <time dateTime={m.at}>{time(m.at)}</time>
                      </header>
                    )}
                    {m.text && <p>{m.text}</p>}
                    {m.files.map((f) => (
                      <a key={f.url} href={f.url} target="_blank" rel="noreferrer">
                        {f.name}
                      </a>
                    ))}
                  </article>
                );
              })}
              {!d.messages.length && !d.problem && <p className={styles.quiet}>No messages were kept for this application.</p>}
            </section>
            <aside>
              {answers.length > 0 && (
                <section>
                  <h2>Answers</h2>
                  <dl>
                    {answers.map(([q, v]) => (
                      <div key={q}>
                        <dt>{q}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              {d.vouches.length > 0 && (
                <section>
                  <h2>Vouches</h2>
                  {d.vouches.map((v: any, i: number) => (
                    <p key={i}>
                      <b>
                        {v.name}, {v.kind === "RECOMMEND" ? "for" : "against"}
                      </b>
                      {v.note && <span>{v.note}</span>}
                    </p>
                  ))}
                </section>
              )}
              {d.earlier.length > 0 && (
                <section>
                  <h2>Other applications</h2>
                  {d.earlier.map((e: any) => (
                    <Link key={e.id} href={`/dashboard/recruitment?application=${e.id}`}>
                      {day(e.submitted_at)} · {statusOf(e.status)}
                    </Link>
                  ))}
                </section>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
