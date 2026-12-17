"use client";
// After Action Report editor: result, report, any number of screenshots (drop, paste or browse), and the fleet as it
// was signed up, with a swap for anyone who was replaced. Saving posts it in the alliance chat; later saves, screenshot
// changes and swaps edit that same post.
import { useEffect, useRef, useState } from "react";
import { api } from "./port-battles/helpers";
import BattleScoreboard from "./BattleScoreboard";
import styles from "./AarEditor.module.css";

const RESULTS = [
  ["WIN", "Win"],
  ["DRAW", "Draw"],
  ["LOSS", "Loss"],
] as const;
const ROLE_ORDER = ["Heavy", "Combat", "Siege", "Flanker", "Barrels", "Huracan"];
const MAX_UPLOAD = 3 * 1024 * 1024;

/** Big screenshots are re-encoded in the browser (WebP, longest side ≤ 3000px) so uploads stay quick. */
async function asDataUrl(file: File): Promise<string> {
  const read = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("Couldn't read that image."));
      r.readAsDataURL(blob);
    });
  if (file.size <= MAX_UPLOAD || file.type === "image/gif") return read(file);
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
  return read(blob ?? file);
}
const ago = (iso?: string | null) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString();
};

export default function PBReportEditor({ battleId, onChanged }: { battleId: string; onChanged?: () => void }) {
  const [data, setData] = useState<any>(null);
  const [result, setResult] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [dragImage, setDragImage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [swapping, setSwapping] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = data && (result !== (data.review?.result ?? "") || notes !== (data.review?.notes ?? ""));

  function take(d: any, resetText = false) {
    setData(d);
    if (resetText) {
      setResult(["WIN", "DRAW", "LOSS"].includes(d.review?.result) ? d.review.result : "");
      setNotes(d.review?.notes ?? "");
    }
  }
  useEffect(() => {
    void api(`/port-battles/${battleId}/aar`)
      .then((d) => take(d, true))
      .catch((e) => setError(e.message));
  }, [battleId]);
  // While the bot is posting or editing the alliance-chat post, check back every few seconds.
  useEffect(() => {
    if (!data?.review?.pending) return;
    const t = setTimeout(() => void api(`/port-battles/${battleId}/aar`).then((d) => take(d)).catch(() => {}), 3000);
    return () => clearTimeout(t);
  }, [data, battleId]);

  async function upload(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    const room = (data?.maxImages ?? 10) - (data?.images?.length ?? 0);
    if (images.length > room) setNotice(`Only ${Math.max(0, room)} more screenshot${room === 1 ? "" : "s"} fit (10 at most).`);
    setError("");
    for (const file of images.slice(0, Math.max(0, room))) {
      setUploading((n) => n + 1);
      try {
        take(await api(`/port-battles/${battleId}/aar/images`, { method: "POST", body: JSON.stringify({ data: await asDataUrl(file) }) }));
      } catch (e: any) {
        setError(e.message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }
  // Paste anywhere while the editor is open: images become screenshots, text still pastes normally.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      void upload(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  async function act(fn: () => Promise<any>, message?: string, notify = false) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const d = await fn();
      if (d?.battle) take(d);
      if (message) setNotice(message);
      if (notify) onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    act(async () => {
      const d = await api(`/port-battles/${battleId}/aar`, { method: "PUT", body: JSON.stringify({ result, notes }) });
      take(d, true);
      return d;
    }, undefined, true);
  const closeWithoutScreenshots = () => {
    if (
      !window.confirm(
        "Close this AAR without screenshots? It will be removed from the Discord pending list without posting an empty AAR to alliance chat. You can still add screenshots later.",
      )
    )
      return;
    void act(
      async () => {
        const d = await api(`/port-battles/${battleId}/aar/close-without-screenshots`, {
          method: "POST",
          body: JSON.stringify({ ...(result ? { result } : {}), ...(notes.trim() ? { notes } : {}) }),
        });
        take(d, true);
        return d;
      },
      "Battle closed out without screenshots and removed from the Discord pending AAR list.",
      true,
    );
  };
  function reorder(targetId: string) {
    if (!dragImage || dragImage === targetId) return;
    const ids = data.images.map((i: any) => i.id).filter((id: string) => id !== dragImage);
    ids.splice(ids.indexOf(targetId), 0, dragImage);
    setData({ ...data, images: ids.map((id: string) => data.images.find((i: any) => i.id === id)) });
    void act(() => api(`/port-battles/${battleId}/aar/images`, { method: "PUT", body: JSON.stringify({ order: ids }) }));
  }

  if (!data) return <p>{error || "Loading the AAR…"}</p>;
  const review = data.review,
    submitted = Boolean(review?.submitted);
  const groups = ROLE_ORDER.concat([...new Set<string>(data.fleet.map((s: any) => s.role ?? "Not placed"))].filter((r) => !ROLE_ORDER.includes(r)))
    .map((role) => [role, data.fleet.filter((s: any) => (s.role ?? "Not placed") === role)] as const)
    .filter(([, list]) => list.length);

  return (
    <section className={styles.aar}>
      <div className={styles.status} data-tone={review?.postError ? "error" : review?.pending ? "pending" : submitted ? "done" : "draft"}>
        {review?.postError
          ? `Not posted: ${review.postError}`
          : review?.pending
            ? "Posting to the alliance chat…"
            : submitted && review?.messageId
              ? `Posted in the alliance chat · updated ${ago(review.postedAt)}`
              : !data.allianceChannelSet
                ? "No alliance channel is set, so the AAR will only be saved here. Choose one in Admin › Port Battles."
                : "Not posted yet. Save to post it in the alliance chat."}
      </div>

      <fieldset className={styles.results}>
        <legend>Result</legend>
        {RESULTS.map(([v, label]) => (
          <button key={v} type="button" data-result={v} aria-pressed={result === v} onClick={() => setResult(v)}>
            {label}
          </button>
        ))}
      </fieldset>

      <label className={styles.report}>
        Report
        <textarea rows={6} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What happened, what worked, what to fix next time…" />
      </label>

      <div>
        <h3 className={styles.h}>
          Screenshots <span>{data.images.length} / {data.maxImages}</span>
        </h3>
        <div
          className={styles.drop}
          data-over={dragOver || undefined}
          onDragOver={(e) => {
            if ([...e.dataTransfer.types].includes("Files")) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragOver(false);
            void upload([...e.dataTransfer.files]);
          }}
        >
          {data.images.length > 0 && (
            <ol className={styles.thumbs}>
              {data.images.map((img: any, i: number) => (
                <li
                  key={img.id}
                  draggable
                  data-dragging={dragImage === img.id || undefined}
                  onDragStart={(e) => {
                    setDragImage(img.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDragImage(null)}
                  onDragOver={(e) => {
                    if (dragImage) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    if (!dragImage) return;
                    e.preventDefault();
                    e.stopPropagation();
                    reorder(img.id);
                    setDragImage(null);
                  }}
                >
                  <a href={img.url} target="_blank" rel="noreferrer" title="Open full size">
                    <img src={img.url} alt={`Screenshot ${i + 1}`} loading="lazy" />
                  </a>
                  <button
                    type="button"
                    aria-label={`Remove screenshot ${i + 1}`}
                    disabled={busy}
                    onClick={() => void act(() => api(`/port-battles/${battleId}/aar/images/${img.id}`, { method: "DELETE" }))}
                  >
                    ✕
                  </button>
                </li>
              ))}
              {Array.from({ length: uploading }, (_, i) => (
                <li key={`up${i}`} className={styles.uploading}>
                  Uploading…
                </li>
              ))}
            </ol>
          )}
          <p>
            {uploading && !data.images.length ? "Uploading…" : "Drop screenshots here, paste them (Ctrl+V), or "}
            <button type="button" className={styles.link} onClick={() => fileInput.current?.click()}>
              browse
            </button>
            .{data.images.length > 1 && " Drag to reorder."}
          </p>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              void upload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      <div>
        <h3 className={styles.h}>
          Fleet <span>{data.fleet.length}</span>
        </h3>
        {groups.length ? (
          <dl className={styles.fleet}>
            {groups.map(([role, list]) => (
              <div key={role}>
                <dt>{role}</dt>
                <dd>
                  {list.map((s: any) => (
                    <span key={s.signupId}>
                      {s.name}
                      {s.horn && <em>Horn</em>}
                      {s.flare && <em>Flare</em>}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={styles.muted}>Nobody was placed in the fleet for this battle.</p>
        )}
        {swapping ? (
          <SwapPanel
            battleId={battleId}
            fleet={data.fleet}
            others={data.others}
            busy={busy}
            onCancel={() => setSwapping(false)}
            onSwap={(body, label) =>
              act(async () => {
                const d = await api(`/port-battles/${battleId}/aar/swap`, { method: "POST", body: JSON.stringify(body) });
                setSwapping(false);
                return d;
              }, label)
            }
          />
        ) : (
          data.fleet.length > 0 && (
            <button type="button" className={styles.swapButton} onClick={() => setSwapping(true)}>
              Swap a player
            </button>
          )
        )}
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className={styles.actions}>
        <button type="button" className="goldButton" disabled={busy || !result || (submitted && !dirty)} onClick={() => void save()}>
          {busy ? "Saving…" : submitted ? (dirty ? "Update AAR post" : "Up to date") : "Save & post AAR"}
        </button>
        {!submitted && (
          <>
            <button type="button" className="outlineButton" disabled={busy} onClick={closeWithoutScreenshots}>
              Close without screenshots
            </button>
            <small className={styles.muted}>Saving also closes the battle. If screenshots are lost, close it without screenshots to clear the Discord pending list.</small>
          </>
        )}
      </div>
      <BattleScoreboard battleId={battleId} refreshKey={(data?.images?.length ?? 0) * 100 + (review?.revision ?? 0)} />
    </section>
  );
}

function SwapPanel({
  battleId,
  fleet,
  others,
  busy,
  onCancel,
  onSwap,
}: {
  battleId: string;
  fleet: any[];
  others: any[];
  busy: boolean;
  onCancel: () => void;
  onSwap: (body: any, label: string) => void;
}) {
  const [out, setOut] = useState("");
  const [replacement, setReplacement] = useState("");
  const [name, setName] = useState("");
  const [userId, setUserId] = useState("");
  const [members, setMembers] = useState<any[]>([]);
  useEffect(() => {
    void api(`/port-battles/${battleId}/invitations`)
      .then((x) => setMembers(x.members ?? []))
      .catch(() => {});
  }, [battleId]);
  const someoneElse = replacement === "other";
  const matches = name.trim().length > 1 && !userId ? members.filter((m) => `${m.name} ${m.username}`.toLowerCase().includes(name.trim().toLowerCase())).slice(0, 6) : [];
  const outName = fleet.find((s) => s.signupId === out)?.name;
  const inName = someoneElse ? name : others.find((s) => s.signupId === replacement)?.name;
  return (
    <form
      className={styles.swap}
      onSubmit={(e) => {
        e.preventDefault();
        if (!out || !replacement || (someoneElse && !name.trim())) return;
        onSwap(
          { outSignupId: out, in: someoneElse ? (userId ? { userId, name } : { name }) : { signupId: replacement } },
          `${inName} now takes ${outName}'s place in the fleet.`,
        );
      }}
    >
      <label>
        Player in the battle
        <select required value={out} onChange={(e) => setOut(e.target.value)}>
          <option value="">Choose a captain</option>
          {fleet.map((s) => (
            <option key={s.signupId} value={s.signupId}>
              {s.name}
              {s.role ? ` · ${s.role}` : ""}
            </option>
          ))}
        </select>
      </label>
      <label>
        Replaced by
        <select required value={replacement} onChange={(e) => setReplacement(e.target.value)}>
          <option value="">Choose a captain</option>
          {others.map((s) => (
            <option key={s.signupId} value={s.signupId}>
              {s.name}
            </option>
          ))}
          <option value="other">Someone who didn't sign up…</option>
        </select>
      </label>
      {someoneElse && (
        <label className={styles.wide}>
          Their name{members.length ? " (or search Discord)" : ""}
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setUserId("");
            }}
            placeholder="Captain name"
          />
          {userId && <small className={styles.muted}>Linked to their Discord account.</small>}
          {matches.length > 0 && (
            <span className={styles.matches}>
              {matches.map((m) => (
                <button
                  type="button"
                  key={m.userId}
                  onClick={() => {
                    setUserId(m.userId);
                    setName(m.name);
                  }}
                >
                  {m.name} · {m.username}
                </button>
              ))}
            </span>
          )}
        </label>
      )}
      <div className={styles.actions}>
        <button disabled={busy || !out || !replacement || (someoneElse && !name.trim())}>Swap</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
