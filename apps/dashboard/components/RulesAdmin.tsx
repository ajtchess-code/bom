"use client";
// Admin: the server rules. The preview is built from the same parts that the bot posts.
import { useMemo, useState } from "react";
import { BOM_RULES, initialRuleDraft, RULE_LIMITS as L, rulesMessages, type ServerRule } from "@bom/shared";
import DiscordMessages from "./DiscordMessages";
import s from "./RulesAdmin.module.css";

type Data = { title: string; intro: string; rules: ServerRule[]; channelId: string | null; revision: number; posted: boolean };
type Channel = { id: string; name: string };

export default function RulesAdmin({ initial, channels }: { initial: Data; channels: Channel[] }) {
  const [data, setData] = useState(() => initialRuleDraft(initial)), [open, setOpen] = useState(-1);
  const [busy, setBusy] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const changed = JSON.stringify(data) !== saved;
  const change = (next: Partial<Data>) => setData((d) => ({ ...d, ...next }));
  const rule = (i: number, next: Partial<ServerRule>) => change({ rules: data.rules.map((r, n) => (n === i ? { ...r, ...next } : r)) });
  const move = (i: number, by: number) => {
    const rules = [...data.rules], [r] = rules.splice(i, 1);
    rules.splice(i + by, 0, r!);
    change({ rules });
    if (open === i) setOpen(i + by);
  };
  const pages = useMemo(() => rulesMessages(data), [data]);
  const missing = data.rules.findIndex((r) => !r.title.trim());

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/internal/community/rules", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.message ?? "The rules could not be saved. Try again.");
      const next = { ...data, revision: b.revision };
      setData(next);
      setSaved(JSON.stringify(next));
      setNote({ ok: true, text: data.channelId ? "Saved. Discord shows the new rules within 30 seconds." : "Saved. Choose a channel to post the rules in Discord." });
    } catch (e: any) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={s.page}>
      <div className={s.columns}>
        <div className={s.form}>
          <div className={s.top}>
            <label>Heading<input value={data.title} maxLength={L.panelTitle} onChange={(e) => change({ title: e.target.value })} /></label>
            <label>Channel
              <select value={data.channelId ?? ""} onChange={(e) => change({ channelId: e.target.value || null })}>
                <option value="">Do not post</option>
                {data.channelId && !channels.some((c) => c.id === data.channelId) && <option value={data.channelId}>Channel {data.channelId}</option>}
                {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
              </select>
            </label>
          </div>
          <label>Introduction (optional)<textarea rows={2} value={data.intro} maxLength={L.intro} onChange={(e) => change({ intro: e.target.value })} /></label>

          {changed && data.rules === BOM_RULES && <p>The six BOM rules are ready to review. Choose Save and post to publish them.</p>}
          <ol className={s.rules}>
            {data.rules.map((r, i) => (
              <li key={i}>
                <div className={s.head}>
                  <button type="button" className={s.name} aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
                    <b>{i + 1}</b><span>{r.title || "New rule"}</span>{!r.details && <small>No full version</small>}
                  </button>
                  <button type="button" className={s.icon} disabled={i === 0} aria-label={`Move rule ${i + 1} up`} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className={s.icon} disabled={i === data.rules.length - 1} aria-label={`Move rule ${i + 1} down`} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className={s.icon} aria-label={`Remove rule ${i + 1}`} onClick={() => { change({ rules: data.rules.filter((_, n) => n !== i) }); setOpen(-1); }}>×</button>
                </div>
                {open === i && (
                  <div className={s.body}>
                    <label>Title<input autoFocus={!r.title} value={r.title} maxLength={L.title} placeholder="ex: Respect everyone" onChange={(e) => rule(i, { title: e.target.value })} /></label>
                    <label>Short version<input value={r.summary} maxLength={L.summary} placeholder="ex: No insults, slurs or harassment, in chat or in voice." onChange={(e) => rule(i, { summary: e.target.value })} />
                      <small>{r.summary.length}/{L.summary}</small></label>
                    <label>Full version<textarea rows={6} value={r.details} maxLength={L.details} placeholder="What it means, examples, and what happens if someone breaks it. You can use Discord formatting." onChange={(e) => rule(i, { details: e.target.value })} />
                      <small>{r.details.length}/{L.details}</small></label>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className={s.save}>
            <button type="button" className="outlineButton" disabled={data.rules.length >= L.rules} onClick={() => { change({ rules: [...data.rules, { title: "", summary: "", details: "" }] }); setOpen(data.rules.length); }}>Add rule</button>
            <button type="button" className="outlineButton" disabled={busy || JSON.stringify(data.rules) === JSON.stringify(BOM_RULES)} onClick={() => {
              if (data.rules.length && !window.confirm("Replace this draft with the six BOM rules? Your saved rules stay unchanged until you save and post.")) return;
              change({ rules: BOM_RULES });
              setOpen(-1);
              setNote(null);
            }}>Load BOM rules</button>
          </div>
          {note && <p role="status" className={note.ok ? s.ok : s.problem}>{note.text}</p>}
          <div className={s.save}>
            <button type="button" className="goldButton" disabled={busy || !changed || missing >= 0} onClick={() => void save()}>{busy ? "Saving" : "Save and post"}</button>
            {missing >= 0 && <span>Rule {missing + 1} needs a title.</span>}
          </div>
        </div>
        <aside className={s.preview}>
          <h2>Preview</h2>
          {data.rules.some((r) => r.title) ? <DiscordMessages messages={pages} /> : <p>Add your first rule to see how it looks in Discord.</p>}
        </aside>
      </div>
    </div>
  );
}
