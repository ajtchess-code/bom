"use client";
import { useEffect, useRef, useState } from "react";
import EmojiPicker, { EmojiView } from "./EmojiPicker";
import ImageEditor from "./ImageEditor";
import Requests from "./Requests";
import { api, kilobytes, nameFrom, openPicture, toBase64, type Context, type Edit, type Opened, type Picked, type Ready } from "./shared";
import s from "./customize.module.css";
import { Picture } from "./RolePage";

function StickerDialog({ context, onSent, onClose }: { context: Context; onSent: (name: string) => void; onClose: () => void }) {
  const [picture, setPicture] = useState<Opened | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [editing, setEditing] = useState(false);
  const [emoji, setEmoji] = useState<Picked | null>(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), turn = useRef(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const taken = context.stickers.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  /** Shows the real result, not an estimate: the server makes the file that Discord would get. */
  async function prepare(p: Opened, e: Edit | null) {
    const mine = ++turn.current;
    setBusy("Resizing"); setProblem(""); setReady(null); setPicture(p); setEdit(e);
    try {
      const r = await api<Ready>("/media-requests/prepare", { target: "STICKER", data: await toBase64(p.file), edit: e });
      if (mine === turn.current) setReady(r);
    } catch (x: any) { if (mine === turn.current) setProblem(x.message); }
    if (mine === turn.current) setBusy("");
  }
  const open = (file?: File | null) => file && void openPicture(file).then((p) => { if (!name) setName(nameFrom(file.name, 30).replace(/_/g, " ")); void prepare(p, null); }, (e) => setProblem(e.message));
  async function send() {
    setBusy("Sending"); setProblem("");
    try {
      await api("/media-requests", { kind: "STICKER", name: name.trim(), description: description.trim(), tags: "id" in emoji! ? emoji.id : emoji!.char, data: await toBase64(picture!.file), edit });
      onSent(name.trim());
    } catch (e: any) { setProblem(e.message); setBusy(""); }
  }
  const shown = ready && <img src={`data:${ready.mime};base64,${ready.data}`} alt="" width="160" height="160" />;
  return (
    <>
      <dialog ref={dialog} className={s.sticker} aria-label="Upload a file" onCancel={(e) => { e.preventDefault(); if (picking) setPicking(false); else onClose(); }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); open(e.dataTransfer.files[0]); }}>
        <header><div><h2>Upload a file</h2><p>File should be APNG, JPG, PNG, or GIF. It is resized to 320 × 320 and under 512 KB.</p></div><button type="button" className={s.iconButton} aria-label="Close" onClick={onClose}>×</button></header>
        <div className={s.stickerBody}>
          <div className={s.field}><span>Preview</span>
            <div className={s.halves}><span>{shown || <Picture />}</span><span>{shown || <Picture />}</span></div>
            <small className={s.hint} role="status">{busy === "Resizing" ? "Resizing" : ready ? `${ready.edge} × ${ready.edge} · ${kilobytes(ready.bytes)}${ready.animated ? " · moving" : ""}${ready.trimmed ? " · cut to 5 seconds, the longest Discord allows" : ""}` : " "}</small>
          </div>
          <div className={s.field}><span>File <i>*</i></span>
            <div className={s.fake}><span>{picture ? picture.file.name : "Choose a file"}</span>
              {picture && <button type="button" className="tinyButton" onClick={() => setEditing(true)}>Adjust</button>}
              <button type="button" className="tinyButton" onClick={() => input.current?.click()}>Browse</button></div>
            <input ref={input} type="file" hidden accept="image/png,image/apng,image/jpeg,image/gif,image/webp" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
          <div className={s.field}><span>Related Emoji <i>*</i></span>
            <button type="button" className={s.fake} aria-expanded={picking} onClick={() => setPicking(!picking)}>{emoji ? <><EmojiView emoji={emoji} size={22} /><span>{"id" in emoji ? `:${emoji.name}:` : emoji.name}</span></> : <span>Click to select</span>}</button>
            {picking && <div className={s.pickerInline}><EmojiPicker servers={context.servers.slice(0, 1)} onPick={(e) => { setEmoji(e); setPicking(false); }} /></div>}
          </div>
          <label className={s.field}><span>Sticker Name <i>*</i></span><input value={name} maxLength={30} placeholder="ex: cat hug" aria-invalid={taken} onChange={(e) => setName(e.target.value.replace(/[^a-zA-Z0-9_ -]/g, ""))} /></label>
          {taken && <p className={s.problem} role="alert">The server already has a sticker with this name.</p>}
          <label className={s.field}><span>Description</span><textarea rows={3} maxLength={100} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="ex: A grey cat hugging a red heart" />
            <small className={s.hint}>Read aloud to people who cannot see the sticker. Optional, but at least 2 characters.</small></label>
        </div>
        <footer>{problem && <p className={s.problem} role="alert">{problem}</p>}
          <button type="button" className="outlineButton" onClick={onClose}>Never Mind</button>
          <button type="button" className="goldButton" disabled={Boolean(busy) || !ready || !emoji || name.trim().length < 2 || taken || description.trim().length === 1} onClick={() => void send()}>{busy === "Sending" ? "Sending" : "Upload"}</button></footer>
      </dialog>
      {editing && picture && <ImageEditor title="Adjust Sticker" picture={picture} finish="Apply" onClose={() => setEditing(false)} onFinish={(e) => { setEditing(false); void prepare(picture, e); }} />}
    </>
  );
}
export default function StickerPage({ context, me }: { context: Context; me: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [round, setRound] = useState(0);
  return (
    <div className={s.page}>
      <header className={s.top}><h1>Stickers</h1><p>Add a sticker to the server. Any picture works, moving ones too.</p></header>
      <div className={s.start}><button type="button" className="goldButton" onClick={() => setOpen(true)}>Upload Sticker</button><small>{context.free.sticker} free slots</small></div>
      {notice && <p className={s.notice} role="status">{notice}</p>}
      <Requests path="/media-requests" me={me} kinds={["STICKER"]} round={round} />
      {context.stickers.length > 0 && (
        <section className={s.requests}><h2>In the server</h2>
          <div className={s.stickers}>{context.stickers.filter((x) => x.format !== 3).map((x) => <span key={x.id}><img src={`https://media.discordapp.net/stickers/${x.id}.${x.format === 4 ? "gif" : "png"}?size=160`} alt="" width="96" height="96" loading="lazy" /><small>{x.name}</small></span>)}</div>
        </section>
      )}
      {open && <StickerDialog context={context} onClose={() => setOpen(false)} onSent={(name) => { setOpen(false); setRound((n) => n + 1); setNotice(`${name} was sent to Admiralty for approval. You get a message when it is decided.`); }} />}
    </div>
  );
}
