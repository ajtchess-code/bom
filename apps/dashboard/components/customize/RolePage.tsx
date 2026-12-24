"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import ColorPicker from "./ColorPicker";
import EmojiPicker, { EmojiView } from "./EmojiPicker";
import ImageEditor from "./ImageEditor";
import Requests from "./Requests";
import { api, kilobytes, openPicture, toBase64, type Context, type Edit, type Opened, type Picked, type Ready } from "./shared";
import s from "./customize.module.css";

type Style = "solid" | "gradient" | "holographic";
type RoleIcon = { char: string; name: string } | { image: string; bytes: number } | null;
const HOLO = ["#a9c9ff", "#ffbbec", "#ffc3a0"];
const solids = ["#1abc9c", "#2ecc71", "#3498db", "#9b59b6", "#e91e63", "#f1c40f", "#e67e22", "#e74c3c", "#95a5a6", "#607d8b", "#11806a", "#1f8b4c", "#206694", "#71368a", "#ad1457", "#c27c0e", "#a84300", "#992d22", "#979c9f", "#546e7a"];
const pairs = [["#ff5f6d", "#c31432"], ["#f7b733", "#fc4a1a"], ["#56e39f", "#11998e"], ["#89f7fe", "#38b6ff"], ["#a18cd1", "#5b8cff"], ["#ff9ff3", "#f368e0"], ["#e0a899", "#b5838d"], ["#e9d8a6", "#ca9e67"], ["#cfe8cf", "#6b9080"], ["#e2ebf0", "#8fa6bf"], ["#b8a9e0", "#6d5b98"], ["#f3a6c8", "#8c4a75"]];
const themes = [["Ash", "#323339", "#dbdee1", "#949ba4"], ["Dark", "#1a1a1e", "#dbdee1", "#949ba4"], ["Onyx", "#000000", "#dbdee1", "#949ba4"], ["Light", "#ffffff", "#313338", "#5c5e66"]] as const;

const paint = (style: Style, a: string, b: string, light = false): CSSProperties => {
  const stops = (style === "holographic" ? HOLO : style === "gradient" ? [a, b] : [a]).map((c) => (light && style !== "solid" ? `color-mix(in srgb, ${c} 62%, #000)` : c));
  return stops.length === 1 ? { color: stops[0] } : { backgroundImage: `linear-gradient(90deg, ${stops.join(", ")})`, color: "transparent", backgroundClip: "text", WebkitBackgroundClip: "text" };
};
const IconView = ({ icon, size }: { icon: RoleIcon; size: number }) =>
  !icon ? null : "image" in icon ? <img src={icon.image} alt="Role icon" width={size} height={size} /> : <span className={s.char} style={{ fontSize: size * 0.82 }}>{icon.char}</span>;
const Picture = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M5 3h12a3 3 0 0 1 3 3v6.3a6 6 0 0 0-8.7 5.4L11 21H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm2 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm11 7v3h3v2h-3v3h-2v-3h-3v-2h3v-3z" /></svg>
);
const Dropper = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M20.7 3.3a3 3 0 0 0-4.3 0l-3 3-1-1-1.4 1.4 1.1 1L4 15.9V20h4.1l8.2-8.1 1 1 1.4-1.3-1-1 3-3a3 3 0 0 0 0-4.3zM7.3 18H6v-1.3l7.5-7.5 1.3 1.3z" /></svg>
);

/** Two ways to choose a role icon, as in Discord: a picture of your own, or an emoji. */
function IconDialog({ context, onIcon, onClose }: { context: Context; onIcon: (i: RoleIcon) => void; onClose: () => void }) {
  const [tab, setTab] = useState<"image" | "emoji">("image");
  const [picture, setPicture] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function prepare(body: object) {
    setBusy(true);
    try {
      const r = await api<Ready>("/media-requests/prepare", { target: "ROLE_ICON", ...body });
      onIcon({ image: `data:${r.mime};base64,${r.data}`, bytes: r.bytes });
      onClose();
    } catch (e: any) { setProblem(e.message); setPicture(null); }
    setBusy(false);
  }
  const open = (file?: File | null) => file && void openPicture(file).then((p) => { setProblem(""); setPicture(p); }, (e) => setProblem(e.message));
  const pick = (e: Picked) => ("id" in e ? void prepare({ emojiId: e.id }) : (onIcon(e), onClose()));
  return (
    <>
      <dialog ref={dialog} className={s.iconDialog} aria-label="Role icon" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === e.currentTarget && onClose()}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); open(e.dataTransfer.files[0]); }}>
        <div className={s.tabs} role="tablist">
          <button type="button" role="tab" aria-selected={tab === "image"} onClick={() => setTab("image")}>Upload Image</button>
          <button type="button" role="tab" aria-selected={tab === "emoji"} onClick={() => setTab("emoji")}>Emoji</button>
        </div>
        {problem && <p className={s.problem} role="alert">{problem}</p>}
        {tab === "image" ? (
          <div className={s.upload}>
            <span><Picture /></span>
            <p>Choose a PNG or JPG to upload</p>
            <button type="button" className="goldButton" disabled={busy} onClick={() => input.current?.click()}>Browse Files</button>
            <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        ) : busy ? <p className={s.upload}>Getting the emoji</p> : <EmojiPicker servers={context.servers} onPick={pick} />}
      </dialog>
      {picture && <ImageEditor title="Role Icon" picture={picture} finish="Apply" busy={busy} onClose={() => setPicture(null)} onFinish={(edit: Edit) => void toBase64(picture.file).then((data) => prepare({ data, edit }))} />}
    </>
  );
}

export default function RolePage({ context, me }: { context: Context; me: string }) {
  const [name, setName] = useState("");
  const [style, setStyle] = useState<Style>("solid");
  const [first, setFirst] = useState("#5865f2");
  const [second, setSecond] = useState("#ff9ff3");
  const [icon, setIcon] = useState<RoleIcon>(null);
  const [open, setOpen] = useState<0 | 1 | 2>(0);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [round, setRound] = useState(0);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !popup.current?.contains(e.target as Node)) setOpen(0); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", away); };
  }, [open]);
  async function submit() {
    setBusy(true);
    try {
      await api("/custom-roles", {
        name: name.trim(), primaryColor: first, secondaryColor: style === "gradient" ? second : null, gradientDirection: style === "gradient" ? "LEFT_TO_RIGHT" : null,
        holographic: style === "holographic", unicodeEmoji: icon && "char" in icon ? icon.char : null, iconData: icon && "image" in icon ? icon.image : null,
      });
      setNotice("Sent to Admiralty for approval. You get a message when it is decided.");
      setRound((n) => n + 1);
    } catch (e: any) {
      setNotice(e.message === "request_already_pending" ? "You already have a role request waiting." : e.message);
    }
    setBusy(false);
  }
  const line = (look: Style, light = false) => (
    <b style={paint(look, first, second, light)}>{context.me.name}</b>
  );
  const missing = [style !== "solid" && !context.server.roleGradients && "gradient colors", icon && !context.server.roleIcons && "role icons"].filter(Boolean);
  return (
    <div className={s.page}>
      <header className={s.top}><h1>Customization</h1><p>Design your own role. Admiralty approves it, and then your name in Discord changes.</p></header>
      {!context.rolesOpen && <p className={s.problem}>Custom roles are closed at the moment.</p>}
      <div className={s.columns}>
        <div className={s.form}>
          <label className={s.field}><span>Role name <i>*</i></span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="ex: Storm Captain" /></label>
          <fieldset className={s.field}>
            <legend>Role style <i>*</i></legend>
            <div className={s.styles}>
              {(["solid", "gradient", "holographic"] as const).map((k) => (
                <button type="button" key={k} aria-pressed={style === k} onClick={() => setStyle(k)}>
                  <span className={s.sample}><img src={context.me.avatar} alt="" width="32" height="32" /><span>{line(k)}<small>ahoy there, crew</small></span></span>
                  <em>{k[0].toUpperCase() + k.slice(1)}</em>
                </button>
              ))}
            </div>
          </fieldset>
          {style === "holographic" ? <p className={s.hint}>Holographic has fixed colors in Discord.</p> : (
            <fieldset className={s.field}>
              <legend>Role color <i>*</i></legend>
              <div className={s.colors}>
                <div className={s.current} style={{ background: style === "gradient" ? `linear-gradient(90deg, ${first}, ${second})` : first }}>
                  <button type="button" aria-label="Choose a color" aria-expanded={open === 1} onClick={() => setOpen(open === 1 ? 0 : 1)}><Dropper /></button>
                  {style === "gradient" && <button type="button" aria-label="Choose the second color" aria-expanded={open === 2} onClick={() => setOpen(open === 2 ? 0 : 2)}><Dropper /></button>}
                  {open > 0 && <div ref={popup} className={s.popup}>
                    <ColorPicker key={open} label={open === 1 ? "Color" : "Second color"} value={open === 1 ? first : second} onChange={open === 1 ? setFirst : setSecond} />
                  </div>}
                </div>
                <div className={s.swatches} data-style={style}>
                  {style === "solid"
                    ? solids.map((c) => <button type="button" key={c} aria-label={c} aria-pressed={first === c} style={{ background: c }} onClick={() => setFirst(c)} />)
                    : pairs.map(([a, b]) => <button type="button" key={a} aria-label={`${a} to ${b}`} aria-pressed={first === a && second === b} style={{ background: `linear-gradient(180deg, ${a}, ${b})` }} onClick={() => { setFirst(a); setSecond(b); }} />)}
                </div>
              </div>
            </fieldset>
          )}
          <fieldset className={s.field}>
            <legend>Role icon</legend>
            <p className={s.hint}>Shown beside your name. Any picture is fitted to 64 × 64 pixels and under 256 KB.</p>
            <div className={s.iconRow}>
              <span className={s.iconTile}>{icon ? <IconView icon={icon} size={40} /> : <Picture />}</span>
              <button type="button" className="goldButton" onClick={() => setChoosing(true)}>Choose Image</button>
              {icon && <button type="button" className="outlineButton" onClick={() => setIcon(null)}>Remove</button>}
              {icon && "bytes" in icon && <small>64 × 64 · {kilobytes(icon.bytes)}</small>}
            </div>
          </fieldset>
          {missing.length > 0 && <p className={s.hint}>The server does not have {missing.join(" or ")} right now. Your role then uses the first color{icon ? " and may have no icon" : ""}.</p>}
          {notice && <p className={s.notice} role="status">{notice}</p>}
          <button type="button" className={`goldButton ${s.submit}`} disabled={busy || name.trim().length < 2 || !context.rolesOpen} onClick={() => void submit()}>{busy ? "Sending" : "Send for approval"}</button>
        </div>
        <section className={s.themes} aria-label="Preview">
          {themes.map(([label, background, text, muted]) => (
            <div key={label} style={{ background, color: text }}>
              <img src={context.me.avatar} alt="" width="40" height="40" />
              <p><span>{line(style, label === "Light")}<IconView icon={icon} size={20} /><time style={{ color: muted }} suppressHydrationWarning>{new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></span>ahoy there, crew</p>
            </div>
          ))}
          <small>In light mode, Discord darkens gradient roles so that they can be read.</small>
        </section>
      </div>
      <Requests path="/custom-roles" me={me} round={round} />
      {choosing && <IconDialog context={context} onIcon={setIcon} onClose={() => setChoosing(false)} />}
    </div>
  );
}
export { Picture };
