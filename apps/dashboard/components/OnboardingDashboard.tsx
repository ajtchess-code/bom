"use client";
// Admin: guilds joining and leaving the alliance, and the prefix and connected-role rules behind them.
import { useEffect, useState } from "react";
import GuildRules from "./GuildRules";
import s from "./Onboarding.module.css";

type Guild = { roleId: string; prefix: string; name: string | null; color: string | null; members: number; leaders: string[] };
type Entry = { id: string; action: string; role_id: string; prefix: string; status: string; total: number; done: number; problem: string | null; created_at: string };
type Person = { id: string; name: string; avatar: string | null; why?: string };
type Plan = { prefix: string; leave: Person[]; stay: Person[] };

async function call(path: string, init: RequestInit = {}) {
  const r = await fetch("/api/internal" + path, { ...init, headers: init.body ? { "content-type": "application/json" } : {}, cache: "no-store" });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.message ?? b.error ?? "That did not work. Try again.");
  return b;
}
const post = (path: string, body: object) => call(path, { method: "POST", body: JSON.stringify(body) });
const Face = ({ p }: { p: Person }) => (p.avatar ? <img src={p.avatar} alt="" width={32} height={32} /> : <i className={s.letter}>{p.name.slice(0, 1)}</i>);
const count = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

export default function OnboardingDashboard({ initial, problem, meta: firstMeta }: { initial: { guilds: Guild[]; log: Entry[] }; problem: string; meta: any }) {
  const [guilds, setGuilds] = useState(initial.guilds), [log, setLog] = useState(initial.log), [meta, setMeta] = useState(firstMeta);
  const [tag, setTag] = useState(""), [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(problem ? { ok: false, text: problem } : null);
  const [chosen, setChosen] = useState(""), [plan, setPlan] = useState<Plan | null>(null), [refreshing, setRefreshing] = useState(false);
  const running = log.filter((e) => e.status === "RUNNING");
  async function reload() {
    const [g, m] = await Promise.all([call("/alliance/guilds"), call("/membership/settings")]);
    setGuilds(g.guilds);
    setLog(g.log);
    setMeta(m);
  }
  async function act(run: () => Promise<string>) {
    setBusy(true);
    setNote(null);
    try {
      setNote({ ok: true, text: await run() });
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }
  // Follow a removal until it ends.
  useEffect(() => {
    if (!running.length) return;
    const t = setInterval(() => {
      void call("/alliance/log").then((next: Entry[]) => {
        setLog(next);
        if (!next.some((e) => e.status === "RUNNING")) void reload().catch(() => {});
      }).catch(() => {});
    }, 1500);
    return () => clearInterval(t);
  }, [running.length]);
  const choose = (roleId: string) => {
    setChosen(roleId);
    setPlan(null);
    if (roleId) void act(async () => (setPlan(await call(`/alliance/guilds/${roleId}/removal`)), ""));
  };
  const clean = tag.trim().replace(/^\[|\]$/g, "").trim();
  return (
    <div className={s.page}>
      {note?.text && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}
      <section className={s.panel}>
        <h2>Add a guild</h2>
        <p className={s.quiet}>This makes the guild&apos;s role as a copy of the DED role, places it below that role, connects it to the alliance role, and sets the nickname prefix.</p>
        <form
          className={s.add}
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              const made = await post("/alliance/guilds", { tag: clean });
              setTag("");
              await reload();
              return `${made.prefix} was added.`;
            });
          }}
        >
          <label>
            Guild tag
            <input value={tag} onChange={(e) => setTag(e.target.value)} maxLength={14} placeholder="ex: KKG" autoComplete="off" />
          </label>
          <button className="primaryAction" disabled={busy || !clean}>{clean ? `Add [${clean}]` : "Add guild"}</button>
        </form>
        <ul className={s.list}>
          {guilds.map((g) => (
            <li key={g.roleId}>
              <i className={s.dot} style={{ background: g.color ?? "var(--cc-muted)" }} />
              <span>
                <b>{g.prefix}</b>
                <small>{g.name ? `${count(g.members)}${g.leaders.length ? ` · Led by ${g.leaders.join(", ")}` : " · No alliance leader yet"}` : "The role was deleted in Discord"}</small>
              </span>
            </li>
          ))}
          {!guilds.length && <li>No guilds are in the alliance yet.</li>}
        </ul>
      </section>

      <section className={s.panel}>
        <h2>Remove a guild</h2>
        <p className={s.quiet}>Everyone with the guild&apos;s role is kicked from the server. Then the role, its prefix and its role connections are deleted.</p>
        <select value={chosen} onChange={(e) => choose(e.target.value)} disabled={busy} aria-label="Guild to remove" className={s.search}>
          <option value="">Choose a guild</option>
          {guilds.map((g) => <option key={g.roleId} value={g.roleId}>{g.prefix} · {count(g.members)}</option>)}
        </select>
        {chosen && !plan && busy && <p className={s.quiet}>Looking up the members…</p>}
        {plan && (
          <div className={s.danger}>
            <h3>{plan.leave.length ? `${count(plan.leave.length)} will be kicked` : "Nobody will be kicked"}</h3>
            {plan.leave.length > 0 && <ul className={`${s.list} ${s.people}`}>{plan.leave.map((p) => <li key={p.id}><Face p={p} /><span>{p.name}</span></li>)}</ul>}
            {plan.stay.length > 0 && (
              <>
                <p>These people stay and only lose the role:</p>
                <ul className={`${s.list} ${s.people}`}>{plan.stay.map((p) => <li key={p.id}><Face p={p} /><span>{p.name}<small>{p.why}</small></span></li>)}</ul>
              </>
            )}
            <div className={s.actions}>
              <button
                className="dangerAction"
                disabled={busy}
                onClick={() => void act(async () => {
                  await post(`/alliance/guilds/${chosen}/removal`, { userIds: plan.leave.map((p) => p.id) });
                  setLog(await call("/alliance/log"));
                  setPlan(null);
                  setChosen("");
                  return "";
                })}
              >
                {plan.leave.length ? `Kick ${count(plan.leave.length)} and remove ${plan.prefix}` : `Remove ${plan.prefix}`}
              </button>
              <button className="outlineButton" disabled={busy} onClick={() => choose("")}>Cancel</button>
            </div>
          </div>
        )}
        {running.map((e) => (
          <div key={e.id} role="status">
            <p>Removing {e.prefix}: {e.done} of {e.total}</p>
            <div className={s.bar}><i style={{ width: `${e.total ? (e.done / e.total) * 100 : 100}%` }} /></div>
          </div>
        ))}
      </section>

      {log.some((e) => e.status !== "RUNNING") && (
        <section className={s.panel}>
          <h2>Recent changes</h2>
          <ul className={s.list}>
            {log.filter((e) => e.status !== "RUNNING").map((e) => (
              <li key={e.id}>
                <span>
                  <b>{e.prefix} {e.action === "ADDED" ? "joined" : e.status === "DONE" ? "was removed" : "could not be removed"}</b>
                  <small>{new Date(e.created_at).toLocaleString()}{e.action === "REMOVED" ? ` · ${count(e.done)} kicked` : ""}</small>
                  {e.problem && <small className={s.problem}>{e.problem}</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <GuildRules
        api={(path, init) => call("/membership" + path, init)}
        meta={meta}
        toast={(text) => setNote({ ok: true, text })}
        refresh={reload}
        refreshing={refreshing}
        refreshOptions={async () => {
          setRefreshing(true);
          await call("/membership/discord-context").then((x) => setMeta((m: any) => ({ ...m, discord: x.discord }))).catch(() => {});
          setRefreshing(false);
        }}
      />
    </div>
  );
}
