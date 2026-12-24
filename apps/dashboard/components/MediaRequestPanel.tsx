"use client";
import { useEffect, useState } from "react";
type Kind = "EMOJI" | "ANIMATED_EMOJI" | "STICKER" | "SOUNDBOARD";
const kinds: Record<Kind, string> = {
  EMOJI: "Emoji",
  ANIMATED_EMOJI: "Animated emoji",
  STICKER: "Sticker",
  SOUNDBOARD: "Soundboard clip",
};
async function readSound(file: File) {
  if (file.type !== "audio/mpeg" || file.size > 512 * 1024) throw new Error("Choose an MP3 under 512 KB and five seconds.");
  let binary = "";
  for (const byte of new Uint8Array(await file.arrayBuffer())) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(`/api/internal/membership/media-requests${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error ?? `Request failed (${r.status})`);
  return json;
}
export default function MediaRequestPanel({ admin = false }: { admin?: boolean }) {
  const [name, setName] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [list, setList] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [notes, setNotes] = useState<Record<string, string>>({});
  async function refresh() {
    try {
      setList(await api(""));
    } catch (e: any) {
      setNotice(e.message);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function submit() {
    if (!file || name.trim().length < 2) return;
    setBusy(true);
    try {
      await api("", { method: "POST", body: JSON.stringify({ kind: "SOUNDBOARD", name: name.trim(), data: await readSound(file) }) });
      setName("");
      setFile(null);
      setNotice("Sent to Admiralty for approval.");
      await refresh();
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function decide(id: string, approved: boolean) {
    if (!confirm(approved ? "Publish this guild expression to Discord?" : "Decline this request?")) return;
    setBusy(true);
    try {
      await api(`/${encodeURIComponent(id)}/decision`, {
        method: "POST",
        body: JSON.stringify({ approved, note: notes[id] || undefined }),
      });
      await refresh();
      setNotice(approved ? "Published to Discord." : "Request declined.");
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }
  const pending = list.filter((x) => x.status === "PENDING");
  return (
    <section className="membershipPanel mediaRequestsPanel">
      <header>
        <h2>{admin ? "Admiralty Media Approval Queue" : "Request a soundboard clip"}</h2>
        <p>
          {admin
            ? "Review and publish submissions to Discord. Uploads are never published before you approve them."
            : "Send a short MP3. Admiralty listens to it before it is added."}
        </p>
      </header>
      {!admin && (
        <div className="mediaRequestForm">
          <label>
            Name
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="ex: broadside" />
          </label>
          <label>
            MP3, at most five seconds and 512 KB
            <input type="file" accept="audio/mpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <button
            type="button"
            className="goldButton"
            onClick={() => void submit()}
            disabled={busy || !file || name.trim().length < 2}
          >
            {busy ? "Submitting…" : "Send for approval"}
          </button>
        </div>
      )}
      {notice && (
        <p className="mediaRequestsNotice" role="status">
          {notice}
        </p>
      )}
      <div className="mediaRequestsList">
        <div className="panelHead">
          <h3>{admin ? `${pending.length} pending approval` : "Your requests"}</h3>
          <button className="outlineButton" type="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
        {(admin ? pending : list.filter((r) => r.kind === "SOUNDBOARD")).map((r) => (
          <article key={r.id}>
            <span>
              <b>
                {kinds[r.kind as Kind] ?? r.kind} · {r.name}
              </b>
              <small>
                {admin ? `Member ${r.user_id} · ` : ""}
                {r.status} · {new Date(r.created_at).toLocaleDateString()}
              </small>
              {r.description && <small>{r.description}</small>}
              {r.reviewer_note && <small>{r.reviewer_note}</small>}
              {r.status === "PENDING" &&
                (r.kind === "SOUNDBOARD" ? (
                  <audio
                    controls
                    preload="none"
                    src={`/api/internal/membership/media-requests/${r.id}/preview`}
                  />
                ) : (
                  <img
                    className="mediaRequestPreview"
                    src={`/api/internal/membership/media-requests/${r.id}/preview`}
                    alt={`Preview ${r.name}`}
                  />
                ))}
            </span>
            {admin && (
              <div className="mediaApprovalControls">
                <input
                  value={notes[r.id] ?? ""}
                  maxLength={500}
                  placeholder="Admiralty note (optional)"
                  onChange={(e) => setNotes((current) => ({ ...current, [r.id]: e.target.value }))}
                />
                <div className="buttonRow">
                  <button
                    type="button"
                    disabled={busy}
                    className="outlineButton"
                    onClick={() => void decide(r.id, false)}
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="goldButton"
                    onClick={() => void decide(r.id, true)}
                  >
                    Approve & Publish
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
        {!(admin ? pending : list.filter((r) => r.kind === "SOUNDBOARD")).length && (
          <p className="muted">{admin ? "No submissions awaiting approval." : "No requests yet."}</p>
        )}
      </div>
    </section>
  );
}
