"use client";
import { useEffect, useState } from "react";

/** The 22 characters that name a Misfit Replay clip, when a review's video is one. */
export const replayId = (url: string) => /\/replay\/([A-Za-z0-9]{22})(?:\/video\.mp4)?\/?$/.exec(url)?.[1] ?? null;
export const askForClip = (id: string) =>
  fetch("/api/replay/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
    .then(async (r) => ({ ok: r.ok, ...((await r.json()) as { title?: string; video?: string; error?: string }) }));

type State = { until: number; waiting: boolean; percent: number; name: string; online: boolean; gone?: boolean };
/** Says where a clip is playing from, and brings the uploaded copy back after it was deleted. */
export default function ReplayCopy({ id, onReady }: { id: string; onReady: () => void }) {
  const [state, setState] = useState<State | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let playable: boolean | undefined;
    const look = async () => {
      const r = await fetch("/api/replay/clip?id=" + id).catch(() => null);
      if (!r || (!r.ok && r.status !== 404)) return;
      const next: State = r.ok ? await r.json() : { gone: true };
      setState(next);
      const now = !next.gone && (next.until > 0 || next.online);
      if (now && playable === false) onReady(); // load the video again now that there is one
      playable = now;
    };
    void look();
    const timer = setInterval(() => !document.hidden && void look(), 5000);
    return () => clearInterval(timer);
  }, [id, asked]);
  if (!state) return null;
  if (state.gone) return <p className="prClipCopy">This clip&apos;s link was removed.</p>;
  const { name } = state;
  return (
    <p className="prClipCopy" role="status">
      {state.until > 0
        ? `Uploaded copy, deleted ${new Date(state.until).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. Your drawings and notes stay.`
        : state.waiting
          ? state.online
            ? `Playing from ${name}'s PC while it uploads, ${state.percent}%.`
            : `Upload paused at ${state.percent}%. It continues when ${name}'s PC is on.`
          : `The uploaded copy was deleted after 48 hours. ${state.online ? `Playing from ${name}'s PC for now.` : `${name} can upload it again from Misfit Replay.`}`}
      {!state.until && !state.waiting && (
        <button type="button" className="tinyButton" onClick={() => void askForClip(id).then(() => setAsked((n) => n + 1))}>
          Upload again
        </button>
      )}
    </p>
  );
}
