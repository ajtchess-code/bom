"use client";
// Alliance leaders give the leader and officer roles to members of their own guild.
import { useState } from "react";
import s from "./Onboarding.module.css";

type Person = { id: string; name: string; username: string; avatar: string | null; leader: boolean; officer: boolean };
type Data = { me: string; guilds: { roleId: string; prefix: string; members: Person[] }[] };

export default function AllianceSelfService({ initial, problem }: { initial: Data | null; problem: string }) {
  const [data, setData] = useState(initial), [q, setQ] = useState(""), [busy, setBusy] = useState(""), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  async function give(p: Person, role: "leader" | "officer") {
    if (role === "leader" && !confirm(`Make ${p.name} an Alliance Leader? They will be able to do everything on this page.`)) return;
    setBusy(p.id + role);
    setNote(null);
    try {
      const r = await fetch("/api/internal/alliance/self", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: p.id, role }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.message ?? "That did not work. Try again.");
      setData((d) => d && { ...d, guilds: d.guilds.map((g) => ({ ...g, members: g.members.map((m) => (m.id === p.id ? { ...m, [role]: true } : m)) })) });
      setNote({ ok: true, text: `${p.name} is now an Alliance ${role === "leader" ? "Leader" : "Officer"}.` });
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy("");
    }
  }
  const term = q.trim().toLowerCase();
  return (
    <div className={s.page}>
      <header>
        <h1>Alliance Self-Service</h1>
        <p className={s.quiet}>Give members of your guild the Alliance Leader or Alliance Officer role.</p>
      </header>
      {problem && <p role="alert">{problem}</p>}
      {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}
      {data && <input className={s.search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a member" aria-label="Find a member" />}
      {data?.guilds.map((g) => {
        const shown = g.members.filter((m) => !term || `${m.name} ${m.username}`.toLowerCase().includes(term));
        return (
          <section className={s.panel} key={g.roleId}>
            <h2>{g.prefix}</h2>
            <ul className={s.list}>
              {shown.map((m) => (
                <li key={m.id}>
                  {m.avatar ? <img src={m.avatar} alt="" width={32} height={32} /> : <i className={s.letter}>{m.name.slice(0, 1)}</i>}
                  <span><b>{m.name}{m.id === data.me ? " (you)" : ""}</b><small>@{m.username}</small></span>
                  <div className={s.actions}>
                    {m.leader ? <em className={s.tag}>Alliance Leader</em> : <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void give(m, "leader")}>Make Leader</button>}
                    {m.officer ? <em className={s.tag}>Alliance Officer</em> : <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void give(m, "officer")}>Make Officer</button>}
                  </div>
                </li>
              ))}
              {!shown.length && <li>No members found.</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
