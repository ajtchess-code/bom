"use client";
import { useRef, useState } from "react";
import ImageEditor from "./ImageEditor";
import Requests from "./Requests";
import { api, emojiUrl, nameFrom, openPicture, toBase64, type Context, type Edit, type Opened } from "./shared";
import s from "./customize.module.css";

export default function EmojiPage({ context, me }: { context: Context; me: string }) {
  const [picture, setPicture] = useState<Opened | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const own = context.servers.find((g) => g.name === context.server.name)?.emojis ?? [];
  const wrong = !/^[a-zA-Z0-9_]{2,32}$/.test(name) ? (name ? "Use 2 to 32 letters, numbers or underscores." : "") : own.some((e) => e.name.toLowerCase() === name.toLowerCase()) ? "The server already has an emoji with this name." : null;
  const open = (file?: File | null) => file && void openPicture(file).then((p) => { setNotice(""); setProblem(""); setName(nameFrom(file.name)); setPicture(p); }, (e) => setNotice(e.message));
  async function send(edit: Edit) {
    if (wrong !== null) return setProblem(wrong || "Give the emoji a name.");
    setBusy(true);
    try {
      await api("/media-requests", { kind: "EMOJI", name, data: await toBase64(picture!.file), edit });
      setPicture(null);
      setNotice(`:${name}: was sent to Admiralty for approval. You get a message when it is decided.`);
      setRound((n) => n + 1);
    } catch (e: any) { setProblem(e.message); }
    setBusy(false);
  }
  return (
    <div className={s.page} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); open(e.dataTransfer.files[0]); }}>
      <header className={s.top}><h1>Emojis</h1><p>Add an emoji to the server. Pictures and GIFs are fitted to 128 × 128 pixels and under 256 KB for you.</p></header>
      <div className={s.start}>
        <button type="button" className="goldButton" onClick={() => input.current?.click()}>Upload Emoji</button>
        <small>{context.free.emoji} free slots, and {context.free.animated} for moving emojis</small>
        <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {notice && <p className={s.notice} role="status">{notice}</p>}
      <Requests path="/media-requests" me={me} kinds={["EMOJI", "ANIMATED_EMOJI"]} round={round} />
      {own.length > 0 && (
        <section className={s.requests}>
          <h2>In the server</h2>
          <div className={s.gallery}>{own.map((e) => <span key={e.id} title={`:${e.name}:`}><img src={emojiUrl(e)} alt="" width="36" height="36" loading="lazy" /><small>{e.name}</small></span>)}</div>
        </section>
      )}
      {picture && (
        <ImageEditor title="Add Emoji" picture={picture} finish="Finish" busy={busy} onClose={() => setPicture(null)} onFinish={(e) => void send(e)}
          side={(cut) => (
            <>
              <b>Preview</b>
              <div className={s.pair}><span><span className={s.reaction}>{cut(20)} 6</span></span><span>{cut(44)}</span></div>
              <label className={s.field}><span>Emoji name <i>*</i></span>
                <span className={s.clearable}><input value={name} maxLength={32} spellCheck={false} aria-invalid={Boolean(wrong)} onChange={(e) => { setName(e.target.value); setProblem(""); }} />{name && <button type="button" aria-label="Clear the name" onClick={() => setName("")}>×</button>}</span>
              </label>
              {(problem || wrong) && <p className={s.problem} role="alert">{problem || wrong}</p>}
            </>
          )}
        />
      )}
    </div>
  );
}
