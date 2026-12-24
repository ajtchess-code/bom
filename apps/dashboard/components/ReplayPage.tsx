"use client";
import { useEffect, useState } from "react";
import type { ReplayRelease } from "@/lib/replayRelease";
import styles from "@/app/dashboard/misfit/misfit.module.css";
import own from "./ReplayPage.module.css";

type Mine = { id: string; title: string; created: number; seconds: number; bytes: number; online: boolean; preview: boolean };
const post = (action: string, body: object) =>
  fetch("/api/replay/" + action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, body: await r.json() }));
const size = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB");
const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function ReplayPage({ release }: { release: ReplayRelease }) {
  const [clips, setClips] = useState<Mine[] | null>(null);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [system, setSystem] = useState<"windows" | "linux" | "mac">("windows");
  useEffect(() => {
    const agent = navigator.userAgent;
    setSystem(/Mac OS X|Macintosh/.test(agent) ? "mac" : /Linux|X11/.test(agent) && !/Android/.test(agent) ? "linux" : "windows");
    const asked = new URLSearchParams(location.search).get("connect") ?? "";
    if (/^[A-Z0-9]{8}$/.test(asked)) setCode(asked);
    const load = () => void fetch("/api/replay/mine").then((r) => (r.ok ? r.json() : [])).then(setClips).catch(() => setClips([]));
    load();
    const timer = setInterval(() => !document.hidden && load(), 15000);
    return () => clearInterval(timer);
  }, []);
  async function approve() {
    const r = await post("approve", { code }).catch(() => null);
    setNotice(r?.ok ? "Connected. You can go back to Misfit Replay." : (r?.body.error ?? "Could not connect. Try again."));
    if (r?.ok) { setCode(""); history.replaceState(null, "", "/dashboard/replay"); }
  }
  async function forget(clip: Mine) {
    if (!confirm(`Remove the link to "${clip.title}"? The video stays on your PC.`)) return;
    const r = await post("forget", { id: clip.id }).catch(() => null);
    if (r?.ok) setClips((list) => list?.filter((c) => c.id !== clip.id) ?? null);
  }
  const names = { windows: "Windows", linux: "Linux", mac: "macOS" };
  const main = release?.[system];
  return (
    <div className={styles.page}>
      <header className={styles.top}><h1>Misfit Replay</h1></header>
      {code && (
        <div className={styles.call}>
          <span>Connect Misfit Replay on your PC? Approve only if it shows the code <b>{code}</b>.</span>
          <button className="goldButton" onClick={() => void approve()}>Connect</button>
        </div>
      )}
      {notice && <p className={styles.call} role="status">{notice}</p>}
      <section className={styles.hero}>
        <img src="/misfit/crest.webp" alt="" width="104" height="104" />
        <div>
          <p className={styles.lead}>Always keeps the last 20 minutes of World of Sea Battle. Press a key to save them, then paste the link in Discord.</p>
          {main ? (
            <a className="goldButton" href={main}>Download for {names[system]}</a>
          ) : (
            <span className={own.soon}>{release ? `No ${names[system]} build yet` : "The first release is being prepared"}</span>
          )}
          {release && (
            <small>
              {release.version}
              {(["windows", "linux", "mac"] as const).filter((s) => s !== system && release[s]).map((s) => (
                <span key={s}> · <a href={release[s]}>{names[s]}</a></span>
              ))}
              {release.deb && system === "linux" && <span> · <a href={release.deb}>.deb</a></span>}
            </small>
          )}
        </div>
      </section>
      <ol className={styles.steps}>
        <li>Install and open Misfit Replay, then play as usual.</li>
        <li>Press Ctrl + Shift + F9, or any keys you choose, when something worth keeping happens.</li>
        <li>The link is on your clipboard. Paste it anywhere.</li>
      </ol>
      <p className={styles.fine}>
        Windows may say the publisher is unknown. Choose More info, then Run anyway. <a href="https://github.com/ajtchess-code/bom#code-signing-policy">Privacy and signing</a>
      </p>
      <section>
        <h2 className={own.heading}>Your links</h2>
        {clips?.length ? (
          <ul className={own.list}>
            {clips.map((clip) => (
              <li key={clip.id}>
                <img src={`/replay/${clip.id}/thumb.jpg`} alt="" width="112" height="63" loading="lazy" />
                <div>
                  <a href={`/replay/${clip.id}`}>{clip.title}</a>
                  <small>
                    {new Date(clip.created).toLocaleString()} · {time(clip.seconds)} · {size(clip.bytes)}
                    {!clip.online && (clip.preview ? " · Short version only while your PC is off" : " · Your PC is off")}
                  </small>
                </div>
                <a className="tinyButton" href={`/dashboard/battle-review?clip=${clip.id}`}>Review</a>
                <button className="tinyButton" onClick={() => void navigator.clipboard.writeText(`${location.origin}/replay/${clip.id}`)}>Copy</button>
                <button className="tinyButton" onClick={() => void forget(clip)}>Remove</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.fine}>{clips ? "Clips you save appear here. Anyone with a link can watch it." : "Loading…"}</p>
        )}
      </section>
    </div>
  );
}
