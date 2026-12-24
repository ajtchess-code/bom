"use client";
import { useEffect, useState } from "react";
type Kind = "EMOJI" | "ANIMATED_EMOJI" | "STICKER" | "SOUNDBOARD";
const kinds: Record<Kind, string> = {
  EMOJI: "Emoji",
  ANIMATED_EMOJI: "Animated emoji",
  STICKER: "Sticker",
  SOUNDBOARD: "Soundboard clip",
};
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
/** Officers' queue of emojis, stickers and sounds. */
export default function MediaRequestPanel() {
  const [list, setList] = useState<any[]>([]),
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
        <h2>Admiralty Media Approval Queue</h2>
        <p>Review and publish submissions to Discord. Uploads are never published before you approve them.</p>
      </header>
      {notice && (
        <p className="mediaRequestsNotice" role="status">
          {notice}
        </p>
      )}
      <div className="mediaRequestsList">
        <div className="panelHead">
          <h3>{pending.length} pending approval</h3>
          <button className="outlineButton" type="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
        {pending.map((r) => (
          <article key={r.id}>
            <span>
              <b>
                {kinds[r.kind as Kind] ?? r.kind} · {r.name}
              </b>
              <small>
                Member {r.user_id} · {r.status} · {new Date(r.created_at).toLocaleDateString()}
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
          </article>
        ))}
        {!pending.length && (
          <p className="muted">No submissions awaiting approval.</p>
        )}
      </div>
    </section>
  );
}
