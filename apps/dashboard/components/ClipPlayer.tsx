"use client";
import { useRef, useState } from "react";
import styles from "./ClipPlayer.module.css";

type Props = {
  id: string; title: string; name: string; created: number; seconds: string;
  live: boolean; member: boolean; preview: boolean; previewSeconds: string; partial: boolean; accent: string;
};
export default function ClipPlayer(p: Props) {
  // The full clip needs the player's PC. Fall back to the short version if it drops out.
  const [full, setFull] = useState(p.live);
  const [copied, setCopied] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const source = full ? `/replay/${p.id}/video.mp4` : p.preview ? `/replay/${p.id}/preview.mp4` : "";
  return (
    <div className={styles.page} style={{ "--clip": p.accent } as React.CSSProperties}>
      <header className={styles.top}>
        <a href="/">
          <img src="/branding/defaults/crest-small.webp" alt="" width="32" height="32" />
          Band of Misfits
        </a>
      </header>
      <div className={styles.frame}>
        {source ? (
          <video
            key={source} ref={player} src={source} poster={`/replay/${p.id}/thumb.jpg`} controls playsInline preload="metadata"
            onError={() => full && p.preview && setFull(false)}
          />
        ) : (
          <p>This player's PC is off, and no short version has been saved. Try again later.</p>
        )}
      </div>
      <div className={styles.info}>
        <div>
          <h1>{p.title}</h1>
          <p>
            {p.name} · <time suppressHydrationWarning>{new Date(p.created).toLocaleString()}</time> · {p.seconds}
          </p>
        </div>
        <div className={styles.actions}>
          <button
            className="goldButton"
            onClick={() => void navigator.clipboard.writeText(location.href).then(() => setCopied(true))}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          {p.member && (
            <a className="outlineButton" href={`/dashboard/battle-review?clip=${p.id}`}>
              Open in Video Review
            </a>
          )}
          {p.live && (
            <a className="outlineButton" href={`/replay/${p.id}/video.mp4`} download>
              Download
            </a>
          )}
        </div>
      </div>
      {!full && p.preview && p.partial && (
        <p className={styles.note}>
          Showing the last {p.previewSeconds}. The full clip plays when {p.name}'s PC is on.
        </p>
      )}
    </div>
  );
}
