"use client";
// Alliance leaders and officers keep their guild's Discord invite and logo up to date. Leaders also give the alliance roles.
import { useRef, useState } from "react";
import AllianceWebhooks from "./port-battles/AllianceWebhooks";
import s from "./Onboarding.module.css";

type Person = { id: string; name: string; username: string; avatar: string | null; leader: boolean; officer: boolean };
type Data = { me: string; guilds: Guild[] };
type Guild = { tag: string; roleId: string; prefix: string; members: Person[]; leads: boolean; helps: boolean; invite: string; inviteName: string | null; logo: string | null };

const readFile = (file: File) => new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => fail(new Error("The file could not be read.")); r.readAsDataURL(file); });

function Profile({ guild, onChange }: { guild: Guild; onChange: (next: Partial<Guild>) => void }) {
  const [invite, setInvite] = useState(guild.invite), [busy, setBusy] = useState(""), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), file = useRef<HTMLInputElement>(null);
  async function put(what: "invite" | "logo", body: object, done: (b: any) => string) {
    setBusy(what);
    setNote(null);
    try {
      const r = await fetch(`/api/internal/alliance/self/${guild.roleId}/${what}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.message ?? "That did not work. Try again.");
      const text = done(b);
      setNote({ ok: !b.problems?.length, text: [text, ...(b.problems ?? [])].join(" ") });
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy("");
    }
  }
  const logo = (data: string | null) => put("logo", { data }, (b) => { onChange({ logo: b.logo }); return data ? "The logo is saved." : "The logo is removed."; });
  const saveInvite = (link: string) => put("invite", { invite: link }, (b) => { setInvite(b.invite); onChange({ invite: b.invite, inviteName: b.inviteName }); return b.invite ? `Saved. The links panel now shows ${b.inviteName}.` : "The invite is removed from the links panel."; });
  return (
    <>
      <div className={s.profile}>
        <div className={s.logo}>
          <span>{guild.logo ? <img src={guild.logo} alt={`Logo of ${guild.prefix}`} /> : "No logo"}</span>
          <div>
            <h3>Guild Logo</h3>
            <p className={s.quiet}>Shown on port battle panels and as the icon of the {guild.prefix} role. A square PNG with a clear background looks best.</p>
            <div className={s.actions}>
              <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (f.size > 8_000_000) return setNote({ ok: false, text: "This picture is larger than 8 MB. Choose a smaller one." });
                void logo(await readFile(f));
              }} />
              <button className="outlineButton" disabled={Boolean(busy)} onClick={() => file.current?.click()}>{busy === "logo" ? "Saving…" : guild.logo ? "Change Logo" : "Upload Logo"}</button>
              {guild.logo && <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void logo(null)}>Remove</button>}
            </div>
          </div>
        </div>
        <form className={s.invite} onSubmit={(e) => { e.preventDefault(); void saveInvite(invite); }}>
          <h3>Discord Server</h3>
          <p className={s.quiet}>{guild.inviteName ? `The links panel shows ${guild.inviteName}.` : "Add an invite that never expires, and it appears under Alliance Guild Discords in the links panel."}</p>
          <div className={s.actions}>
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="https://discord.gg/…" aria-label={`Discord invite of ${guild.prefix}`} maxLength={200} />
            <button className="primaryButton" disabled={Boolean(busy) || invite.trim() === guild.invite}>{busy === "invite" ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </div>
      {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}
    </>
  );
}

export default function AllianceSelfService({ initial, problem }: { initial: Data | null; problem: string }) {
  const [data, setData] = useState(initial), [q, setQ] = useState(""), [busy, setBusy] = useState(""), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  async function give(roleId: string, p: Person, role: "leader" | "officer") {
    if (role === "leader" && !confirm(`Make ${p.name} an Alliance Leader? They will be able to do everything on this page.`)) return;
    setBusy(p.id + role);
    setNote(null);
    try {
      const r = await fetch("/api/internal/alliance/self", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roleId, userId: p.id, role }) });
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
        <p className={s.quiet}>Manage your guild’s logo, Discord invite and port battle schedule webhook.</p>
      </header>
      {problem && <p role="alert">{problem}</p>}
      {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? s.good : s.problem}>{note.text}</p>}
      {data?.guilds.some((g) => g.leads) && <input className={s.search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a member" aria-label="Find a member" />}
      {data?.guilds.map((g) => {
        const shown = g.members.filter((m) => !term || `${m.name} ${m.username}`.toLowerCase().includes(term));
        return (
          <section className={s.panel} key={g.roleId}>
            <h2>{g.prefix}</h2>
            <AllianceWebhooks tags={[g.tag]} roleId={g.roleId} />
            {g.helps && <Profile guild={g} onChange={(next) => setData((d) => d && { ...d, guilds: d.guilds.map((x) => (x.roleId === g.roleId ? { ...x, ...next } : x)) })} />}
            {g.leads && <><h3>Leaders and Officers</h3><ul className={s.list}>
              {shown.map((m) => (
                <li key={m.id}>
                  {m.avatar ? <img src={m.avatar} alt="" width={32} height={32} /> : <i className={s.letter}>{m.name.slice(0, 1)}</i>}
                  <span><b>{m.name}{m.id === data.me ? " (you)" : ""}</b><small>@{m.username}</small></span>
                  <div className={s.actions}>
                    {m.leader ? <em className={s.tag}>Alliance Leader</em> : <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void give(g.roleId, m, "leader")}>Make Leader</button>}
                    {m.officer ? <em className={s.tag}>Alliance Officer</em> : <button className="outlineButton" disabled={Boolean(busy)} onClick={() => void give(g.roleId, m, "officer")}>Make Officer</button>}
                  </div>
                </li>
              ))}
              {!shown.length && <li>No members found.</li>}
            </ul></>}
          </section>
        );
      })}
    </div>
  );
}
