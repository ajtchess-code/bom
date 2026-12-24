"use client";
// A plain list of people, in groups: BOM's own guilds, or the guilds of the alliance.
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import styles from "./Roster.module.css";

type Member = { id: string; name: string; username: string; avatar: string | null; joinedAt: string | null; role: string | null; color: string | null; marks: string[] };
export type Group = { key: string; name: string; members: Member[] };

export default function Roster({ title, intro, groups, problem }: { title: string; intro: string; groups: Group[]; problem?: string }) {
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("member") ?? "");
  const [only, setOnly] = useState("");
  const marks = useMemo(() => [...new Set(groups.flatMap((g) => g.members.flatMap((m) => m.marks)))], [groups]);
  const q = query.trim().toLowerCase();
  const shown = groups
    .map((g) => ({
      ...g,
      members: g.members.filter((m) => (!only || m.marks.includes(only)) && (!q || m.id === q || `${m.name} ${m.username} ${m.role ?? ""} ${g.name}`.toLowerCase().includes(q))),
    }))
    .filter((g) => g.members.length || (!q && !only));
  const total = new Set(groups.flatMap((g) => g.members.map((m) => m.id))).size;
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>{title}</h1>
          <p>{intro}</p>
        </div>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a member or role" aria-label="Find a member or role" />
      </header>
      {problem ? (
        <p role="alert">{problem}</p>
      ) : (
        <>
          <div className={styles.filters} role="group" aria-label="Show">
            {["", ...marks].map((m) => (
              <button key={m} type="button" className={only === m ? "goldButton" : "outlineButton"} aria-pressed={only === m} onClick={() => setOnly(m)}>
                {m === "" ? `Everyone · ${total}` : `${m === "Away" ? "Away" : `${m}s`} · ${new Set(groups.flatMap((g) => g.members.filter((x) => x.marks.includes(m)).map((x) => x.id))).size}`}
              </button>
            ))}
          </div>
          {shown.map((g) => (
            <section key={g.key} className={styles.group}>
              <h2>
                {g.name} <small>{g.members.length}</small>
              </h2>
              {g.members.length ? (
                <ul>
                  {g.members.map((m) => (
                    <li key={m.id}>
                      {m.avatar ? <img src={m.avatar} alt="" width="28" height="28" loading="lazy" /> : <span className={styles.letter}>{m.name.replace(/^\[[^\]]*\]\s*/, "").slice(0, 1)}</span>}
                      <b title={m.username ? `@${m.username}` : undefined}>{m.name}</b>
                      {m.marks.map((x) => (
                        <em key={x} data-mark={x}>
                          {x}
                        </em>
                      ))}
                      {m.role && (
                        <span className={styles.role}>
                          <i style={{ background: m.color ?? "var(--cc-faint)" }} />
                          {m.role}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No members yet.</p>
              )}
            </section>
          ))}
          {!shown.length && <p>No members match.</p>}
        </>
      )}
    </div>
  );
}
