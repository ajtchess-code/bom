"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  groupExtractedScreenshots,
  mergeScoreboardParts,
  normalizePlayerGuildTag,
  type ExtractedScreenshot,
} from "@bom/shared";
import { api, fmt, rateLabel } from "./helpers";
import styles from "./RankingsAdmin.module.css";

const MAX_BATCH = 20;
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
type GroupMode = "auto" | "single" | "individual";

type QueuedFile = {
  localId: string;
  file: File;
  name: string;
  previewUrl: string;
  status: "queued" | "scanning" | "ready" | "error";
  error?: string;
  uploadId?: string;
  extracted?: ExtractedScreenshot;
  duplicateBattle?: { id: string; portName: string } | null;
  include: boolean;
};

type BattleDraft = {
  draftId: string;
  uploadIds: string[];
  portName: string;
  outcome: string;
  friendlyGuild: string;
  enemyGuild: string;
  rate: string;
  teamSize: string;
  battleDate: string;
  timerHour: string;
  allowDuplicate: boolean;
};

type ImportedBattleRow = {
  id: string;
  portName: string;
  friendlyGuild: string | null;
  enemyGuild: string | null;
  rate: number | null;
  teamSize: number;
  battleSize: string | null;
  timerHour: number | null;
  result: string;
  allyCount: number;
  enemyCount: number;
  unmatchedAllyCount: number;
  imageCount: number;
  startsAt: string | null;
  createdAt: string;
};

async function asDataUrl(file: File): Promise<string> {
  const read = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("Couldn't read that image."));
      r.readAsDataURL(blob);
    });
  if (file.size <= MAX_UPLOAD_BYTES || file.type === "image/gif") return read(file);
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
  return read(blob ?? file);
}

function makeDraft(
  items: QueuedFile[],
  defaults: { friendlyGuild: string; enemyGuild: string; rate: string; battleDate: string; timerHour: string },
): BattleDraft {
  const parts = items.map((i) => i.extracted).filter((x): x is ExtractedScreenshot => Boolean(x));
  const merged = mergeScoreboardParts(parts);
  const detectedSize = Math.max(merged?.left.length ?? 0, merged?.right.length ?? 0, 1);
  return {
    draftId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    uploadIds: items.map((i) => i.uploadId!).filter(Boolean),
    portName: merged?.portName ?? "",
    outcome: merged?.outcome ?? "WIN",
    friendlyGuild: defaults.friendlyGuild,
    enemyGuild: defaults.enemyGuild,
    rate: defaults.rate,
    teamSize: String(detectedSize),
    battleDate: defaults.battleDate,
    timerHour: defaults.timerHour,
    allowDuplicate: items.some((i) => Boolean(i.duplicateBattle && i.include)),
  };
}

export default function RankingsBatchImport({
  allianceGuilds,
  catalogueGuilds,
  onImported,
}: {
  allianceGuilds: string[];
  catalogueGuilds: string[];
  onImported?: () => Promise<void> | void;
}) {
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [groupMode, setGroupMode] = useState<GroupMode>("auto");
  const [drafts, setDrafts] = useState<BattleDraft[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [committedResults, setCommittedResults] = useState<
    Array<{ battleId: string; portName: string; outcome: string; allyCount: number; enemyCount: number; unmatchedAllyCount: number }>
  >([]);
  const [history, setHistory] = useState<ImportedBattleRow[] | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [defFriendly, setDefFriendly] = useState(allianceGuilds[0] ?? "BOM");
  const [defEnemy, setDefEnemy] = useState("");
  const [defRate, setDefRate] = useState("");
  const [defDate, setDefDate] = useState("");
  const [defTimer, setDefTimer] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!defFriendly && allianceGuilds.length > 0) setDefFriendly(allianceGuilds[0]);
  }, [allianceGuilds, defFriendly]);

  useEffect(() => {
    return () => {
      for (const u of previewUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await api("/rankings/admin/imported-battles");
      setHistory(Array.isArray(res.battles) ? res.battles : []);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load imported battles.");
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const addFiles = useCallback(
    (incoming: File[]) => {
      const imgs = incoming.filter((f) => f.type.startsWith("image/"));
      if (!imgs.length) return;
      setError("");
      setNotice("");
      setFiles((prev) => {
        const room = Math.max(0, MAX_BATCH - prev.length);
        if (imgs.length > room) {
          setNotice(`Added ${room} screenshot${room === 1 ? "" : "s"} (max ${MAX_BATCH} per batch).`);
        }
        const added: QueuedFile[] = imgs.slice(0, room).map((file, idx) => {
          const url = URL.createObjectURL(file);
          previewUrlsRef.current.push(url);
          return {
            localId: `${Date.now()}-${prev.length + idx}-${Math.random().toString(36).slice(2, 7)}`,
            file,
            name: file.name || `screenshot-${prev.length + idx + 1}.png`,
            previewUrl: url,
            status: "queued",
            include: true,
          };
        });
        return [...prev, ...added];
      });
    },
    [],
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (!pasted.length) return;
      e.preventDefault();
      addFiles(pasted);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const defaultsSnapshot = useMemo(
    () => ({
      friendlyGuild: defFriendly,
      enemyGuild: defEnemy,
      rate: defRate,
      battleDate: defDate,
      timerHour: defTimer,
    }),
    [defFriendly, defEnemy, defRate, defDate, defTimer],
  );

  const rebuildGroups = useCallback(
    (itemsList: QueuedFile[], mode: GroupMode) => {
      const ready = itemsList.filter(
        (f) => f.status === "ready" && f.uploadId && f.include && f.extracted?.isScoreboard,
      );
      if (!ready.length) {
        setDrafts([]);
        return;
      }
      if (mode === "single") {
        setDrafts([makeDraft(ready, defaultsSnapshot)]);
        return;
      }
      if (mode === "individual") {
        setDrafts(ready.map((r) => makeDraft([r], defaultsSnapshot)));
        return;
      }
      const { groups } = groupExtractedScreenshots(
        ready.map((r) => ({ id: r.localId, extracted: r.extracted!, fileItem: r })),
        10,
      );
      setDrafts(groups.map((g) => makeDraft(g.items.map((x) => x.fileItem), defaultsSnapshot)));
    },
    [defaultsSnapshot],
  );

  async function scanBatch() {
    const toScan = files.filter((f) => f.status === "queued" || f.status === "error");
    if (!toScan.length) {
      rebuildGroups(files, groupMode);
      return;
    }
    setScanning(true);
    setScanDone(0);
    setScanTotal(toScan.length);
    setError("");
    setNotice("");
    setCommittedResults([]);

    let working = [...files];
    const queue = [...toScan];
    const workerCount = Math.min(2, queue.length);

    const runWorker = async () => {
      while (queue.length > 0) {
        const target = queue.shift()!;
        working = working.map((x) => (x.localId === target.localId ? { ...x, status: "scanning", error: undefined } : x));
        setFiles(working);
        try {
          const dataUrl = await asDataUrl(target.file);
          const res = await api("/rankings/admin/import-batch/extract", {
            method: "POST",
            body: JSON.stringify({ data: dataUrl }),
          });
          const validScoreboard = Boolean(res.isScoreboard);
          const isDup = Boolean(res.duplicateBattle);
          working = working.map((x) =>
            x.localId === target.localId
              ? {
                  ...x,
                  status: "ready",
                  uploadId: res.uploadId,
                  extracted: res.extracted,
                  duplicateBattle: res.duplicateBattle ?? null,
                  include: validScoreboard && !isDup,
                }
              : x,
          );
        } catch (err: any) {
          working = working.map((x) =>
            x.localId === target.localId
              ? { ...x, status: "error", error: err?.message ?? "Scan failed", include: false }
              : x,
          );
        } finally {
          setScanDone((n) => n + 1);
          setFiles(working);
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    setScanning(false);
    rebuildGroups(working, groupMode);
  }

  function removeFile(localId: string) {
    const next = files.filter((f) => {
      if (f.localId === localId) {
        URL.revokeObjectURL(f.previewUrl);
        return false;
      }
      return true;
    });
    setFiles(next);
    rebuildGroups(next, groupMode);
  }

  function toggleInclude(localId: string, include: boolean) {
    const next = files.map((f) => (f.localId === localId ? { ...f, include } : f));
    setFiles(next);
    rebuildGroups(next, groupMode);
  }

  function clearQueue() {
    for (const f of files) URL.revokeObjectURL(f.previewUrl);
    setFiles([]);
    setDrafts([]);
    setError("");
  }

  const uploadById = useMemo(() => {
    const m = new Map<string, QueuedFile>();
    for (const f of files) if (f.uploadId) m.set(f.uploadId, f);
    return m;
  }, [files]);

  function refreshDraftPreview(d: BattleDraft, nextUploadIds: string[]): BattleDraft {
    const items = nextUploadIds.map((id) => uploadById.get(id)).filter((x): x is QueuedFile => Boolean(x));
    const merged = mergeScoreboardParts(items.map((i) => i.extracted!).filter(Boolean));
    const detectedSize = Math.max(merged?.left.length ?? 0, merged?.right.length ?? 0, 1);
    return {
      ...d,
      uploadIds: nextUploadIds,
      portName: d.portName || merged?.portName || "",
      outcome: d.outcome || merged?.outcome || "WIN",
      teamSize: String(detectedSize),
      allowDuplicate: d.allowDuplicate || items.some((i) => Boolean(i.duplicateBattle)),
    };
  }

  function moveUpload(uploadId: string, fromDraftId: string, toDraftId: string) {
    if (fromDraftId === toDraftId) return;
    setDrafts((prev) =>
      prev
        .map((d) => {
          if (d.draftId === fromDraftId) {
            return refreshDraftPreview(
              d,
              d.uploadIds.filter((id) => id !== uploadId),
            );
          }
          if (d.draftId === toDraftId) {
            if (d.uploadIds.includes(uploadId)) return d;
            return refreshDraftPreview(d, [...d.uploadIds, uploadId]);
          }
          return d;
        })
        .filter((d) => d.uploadIds.length > 0),
    );
  }

  function splitUpload(uploadId: string, fromDraftId: string) {
    const item = uploadById.get(uploadId);
    if (!item) return;
    setDrafts((prev) => {
      const next = prev
        .map((d) =>
          d.draftId === fromDraftId
            ? refreshDraftPreview(
                d,
                d.uploadIds.filter((id) => id !== uploadId),
              )
            : d,
        )
        .filter((d) => d.uploadIds.length > 0);
      next.push(makeDraft([item], defaultsSnapshot));
      return next;
    });
  }

  function removeUploadFromDraft(uploadId: string, draftId: string) {
    setDrafts((prev) =>
      prev
        .map((d) =>
          d.draftId === draftId
            ? refreshDraftPreview(
                d,
                d.uploadIds.filter((id) => id !== uploadId),
              )
            : d,
        )
        .filter((d) => d.uploadIds.length > 0),
    );
  }

  function updateDraft(draftId: string, patch: Partial<BattleDraft>) {
    setDrafts((prev) => prev.map((d) => (d.draftId === draftId ? { ...d, ...patch } : d)));
  }

  function applyDefaultsToAll() {
    setDrafts((prev) =>
      prev.map((d) => ({
        ...d,
        ...(defFriendly ? { friendlyGuild: defFriendly } : {}),
        ...(defEnemy ? { enemyGuild: defEnemy } : {}),
        ...(defRate ? { rate: defRate } : {}),
        ...(defDate ? { battleDate: defDate } : {}),
        ...(defTimer !== "" ? { timerHour: defTimer } : {}),
      })),
    );
    setNotice("Applied batch defaults to all battle groups.");
  }

  async function commitBatch() {
    if (!drafts.length) return;
    setCommitting(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        battles: drafts.map((d) => ({
          uploadIds: d.uploadIds,
          portName: d.portName.trim() || undefined,
          outcome: d.outcome || "UNKNOWN",
          friendlyGuild: normalizePlayerGuildTag(d.friendlyGuild) ?? undefined,
          enemyGuild: normalizePlayerGuildTag(d.enemyGuild) ?? undefined,
          rate: d.rate ? Number(d.rate) : null,
          teamSize: d.teamSize ? Number(d.teamSize) : null,
          battleDate: d.battleDate || null,
          timerHour: d.timerHour !== "" ? Number(d.timerHour) : null,
          allowDuplicate: d.allowDuplicate,
        })),
      };
      const res = await api("/rankings/admin/import-batch/commit", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const okList = Array.isArray(res.imported) ? res.imported : [];
      const failList = Array.isArray(res.failed) ? res.failed : [];
      setCommittedResults(okList);
      if (failList.length) {
        setError(failList.map((f: any) => `Battle #${Number(f.index) + 1}: ${f.error}`).join(" · "));
      }
      if (okList.length) {
        setNotice(`Imported ${okList.length} battle${okList.length === 1 ? "" : "s"} into Rankings and recalculated Ratings.`);
        clearQueue();
      }
      await loadHistory();
      await onImported?.();
    } catch (e: any) {
      setError(e?.message ?? "Failed to import batch.");
    } finally {
      setCommitting(false);
    }
  }

  async function deleteImported(battleId: string, portName: string) {
    if (!confirm(`Delete imported "${portName}" battle and recalculate Ratings?`)) return;
    setDeletingId(battleId);
    setError("");
    setNotice("");
    try {
      await api(`/rankings/admin/imported-battles/${battleId}`, { method: "DELETE" });
      setNotice(`Deleted imported "${portName}" battle and recalculated Ratings.`);
      await loadHistory();
      await onImported?.();
    } catch (e: any) {
      setError(e?.message ?? "Failed to delete imported battle.");
    } finally {
      setDeletingId(null);
    }
  }

  const pendingScanCount = files.filter((f) => f.status === "queued" || f.status === "error").length;

  return (
    <div className={styles.importWrap}>
      <p className={styles.muted}>
        Upload up to <strong>20 scoreboard screenshots</strong> from any past or off-signup battle. Multi-screenshot battles
        are automatically grouped together by overlapping captains, parsed with host OCR, and added straight to Rankings
        without touching Discord signups or AAR channels.
      </p>

      <div
        className={`${styles.dropZone} ${dragOver ? styles.dropZoneActive : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles([...e.dataTransfer.files]);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          hidden
          onChange={(e) => {
            if (e.target.files) addFiles([...e.target.files]);
            e.target.value = "";
          }}
        />
        <div>
          <strong>Drop up to 20 battle screenshots here, or press Ctrl+V to paste</strong>
          <small className={styles.muted}>
            {files.length} / {MAX_BATCH} queued · PNG, JPEG or WebP · Multi-part scrolled scoreboards are merged automatically
          </small>
        </div>
        <div className={styles.headActions}>
          <button
            type="button"
            className="outlineButton"
            disabled={scanning || committing || files.length >= MAX_BATCH}
            onClick={() => fileInputRef.current?.click()}
          >
            Choose Screenshots
          </button>
          {files.length > 0 && (
            <>
              <button
                type="button"
                className="goldButton"
                disabled={scanning || committing}
                onClick={() => void scanBatch()}
              >
                {scanning
                  ? `Scanning ${scanDone} / ${scanTotal}…`
                  : pendingScanCount > 0
                    ? `Scan ${pendingScanCount} Screenshot${pendingScanCount === 1 ? "" : "s"}`
                    : "Re-group Screenshots"}
              </button>
              <button type="button" className="outlineButton" disabled={scanning || committing} onClick={clearQueue}>
                Clear Batch
              </button>
            </>
          )}
        </div>
      </div>

      {files.length > 0 && (
        <div className={styles.groupModeRow}>
          <label>
            Grouping mode:
            <select
              value={groupMode}
              disabled={scanning || committing}
              onChange={(e) => {
                const next = e.target.value as GroupMode;
                setGroupMode(next);
                rebuildGroups(files, next);
              }}
            >
              <option value="auto">Auto-group by battle (Recommended)</option>
              <option value="single">Combine all into 1 battle</option>
              <option value="individual">1 screenshot = 1 battle</option>
            </select>
          </label>
          <div className={styles.thumbGrid}>
            {files.map((f) => (
              <div key={f.localId} className={styles.thumbCard} data-status={f.status}>
                <img src={f.previewUrl} alt={f.name} />
                <div className={styles.thumbMeta}>
                  <strong title={f.name}>{f.name}</strong>
                  {f.status === "queued" && <small>Queued</small>}
                  {f.status === "scanning" && <small>Scanning OCR…</small>}
                  {f.status === "error" && <small className={styles.error}>{f.error}</small>}
                  {f.status === "ready" && (
                    <small>
                      {f.extracted?.isScoreboard
                        ? `${f.extracted.portName ?? "Scoreboard"} · ${f.extracted.left?.length ?? 0}L / ${f.extracted.right?.length ?? 0}R`
                        : "Not a scoreboard"}
                    </small>
                  )}
                  {f.duplicateBattle && (
                    <small className={styles.dupWarn}>Already in {f.duplicateBattle.portName}</small>
                  )}
                  {f.status === "ready" && f.extracted?.isScoreboard && (
                    <label className={styles.includeCheck}>
                      <input
                        type="checkbox"
                        checked={f.include}
                        onChange={(e) => toggleInclude(f.localId, e.target.checked)}
                      />
                      Include
                    </label>
                  )}
                </div>
                <button
                  type="button"
                  className={styles.resetBtn}
                  disabled={scanning || committing}
                  onClick={() => removeFile(f.localId)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}

      {committedResults.length > 0 && (
        <div className={styles.resultsBox}>
          <strong>Saved Battles:</strong>
          <ul>
            {committedResults.map((r) => (
              <li key={r.battleId}>
                <span>
                  {r.portName} ({r.outcome}) — {r.allyCount} friendly / {r.enemyCount} enemy
                  {r.unmatchedAllyCount > 0 ? ` · ${r.unmatchedAllyCount} without guild` : ""}
                </span>
                <Link href={`/dashboard/after-action-reports?battle=${r.battleId}`} className="outlineButton">
                  View Scoreboard →
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {drafts.length > 0 && (
        <div className={styles.reviewSection}>
          <div className={styles.defaultsBar}>
            <strong>Batch Defaults (optional):</strong>
            <label>
              Friendly Guild
              <select value={defFriendly} onChange={(e) => setDefFriendly(e.target.value)}>
                {(allianceGuilds.length ? allianceGuilds : ["BOM"]).map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </label>
            <label>
              Enemy Guild
              <input
                type="text"
                list="bom-catalogue-guilds"
                placeholder="e.g. WO."
                value={defEnemy}
                onChange={(e) => setDefEnemy(e.target.value)}
              />
            </label>
            <label>
              Ship Rate
              <select value={defRate} onChange={(e) => setDefRate(e.target.value)}>
                <option value="">Any / Unknown</option>
                {[1, 2, 3, 4, 5, 6, 7].map((r) => (
                  <option key={r} value={String(r)}>{rateLabel(r)}</option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input type="date" value={defDate} onChange={(e) => setDefDate(e.target.value)} />
            </label>
            <label>
              Timer Hour
              <select value={defTimer} onChange={(e) => setDefTimer(e.target.value)}>
                <option value="">Unknown</option>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</option>
                ))}
              </select>
            </label>
            <button type="button" className="outlineButton" onClick={applyDefaultsToAll}>
              Apply to All ({drafts.length})
            </button>
          </div>

          <datalist id="bom-catalogue-guilds">
            {catalogueGuilds.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>

          <div className={styles.draftGrid}>
            {drafts.map((d, idx) => (
              <article key={d.draftId} className={styles.draftCard}>
                <header className={styles.draftHead}>
                  <strong>
                    Battle #{idx + 1} · {d.uploadIds.length} screenshot{d.uploadIds.length === 1 ? "" : "s"}
                  </strong>
                  <span>{d.teamSize}v{d.teamSize}</span>
                </header>

                <div className={styles.draftFields}>
                  <label>
                    Port Name
                    <input
                      type="text"
                      value={d.portName}
                      placeholder="Port name"
                      onChange={(e) => updateDraft(d.draftId, { portName: e.target.value })}
                    />
                  </label>
                  <label>
                    Outcome
                    <select value={d.outcome} onChange={(e) => updateDraft(d.draftId, { outcome: e.target.value })}>
                      <option value="WIN">Victory (WIN)</option>
                      <option value="LOSS">Defeat (LOSS)</option>
                      <option value="DRAW">Draw</option>
                      <option value="UNKNOWN">Unknown</option>
                    </select>
                  </label>
                  <label>
                    Friendly Guild
                    <select value={d.friendlyGuild} onChange={(e) => updateDraft(d.draftId, { friendlyGuild: e.target.value })}>
                      {(allianceGuilds.length ? allianceGuilds : ["BOM"]).map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Enemy Guild
                    <input
                      type="text"
                      list="bom-catalogue-guilds"
                      value={d.enemyGuild}
                      placeholder="e.g. WO."
                      onChange={(e) => updateDraft(d.draftId, { enemyGuild: e.target.value })}
                    />
                  </label>
                  <label>
                    Rate
                    <select value={d.rate} onChange={(e) => updateDraft(d.draftId, { rate: e.target.value })}>
                      <option value="">Unknown</option>
                      {[1, 2, 3, 4, 5, 6, 7].map((r) => (
                        <option key={r} value={String(r)}>{rateLabel(r)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Team Size
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={d.teamSize}
                      onChange={(e) => updateDraft(d.draftId, { teamSize: e.target.value })}
                    />
                  </label>
                  <label>
                    Date
                    <input
                      type="date"
                      value={d.battleDate}
                      onChange={(e) => updateDraft(d.draftId, { battleDate: e.target.value })}
                    />
                  </label>
                  <label>
                    Timer Hour
                    <select value={d.timerHour} onChange={(e) => updateDraft(d.draftId, { timerHour: e.target.value })}>
                      <option value="">Unknown</option>
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className={styles.draftThumbs}>
                  {d.uploadIds.map((uid) => {
                    const item = uploadById.get(uid);
                    if (!item) return null;
                    return (
                      <div key={uid} className={styles.draftThumbItem}>
                        <img src={item.previewUrl} alt={item.name} />
                        <div className={styles.draftThumbActions}>
                          <span title={item.name}>{item.name}</span>
                          {drafts.length > 1 && (
                            <select
                              aria-label={`Move ${item.name} to battle`}
                              value={d.draftId}
                              onChange={(e) => moveUpload(uid, d.draftId, e.target.value)}
                            >
                              {drafts.map((opt, j) => (
                                <option key={opt.draftId} value={opt.draftId}>
                                  Battle #{j + 1} ({opt.portName || "Untitled"})
                                </option>
                              ))}
                            </select>
                          )}
                          <div className={styles.thumbBtnRow}>
                            {d.uploadIds.length > 1 && (
                              <button type="button" className={styles.resetBtn} onClick={() => splitUpload(uid, d.draftId)}>
                                Split
                              </button>
                            )}
                            <button type="button" className={styles.resetBtn} onClick={() => removeUploadFromDraft(uid, d.draftId)}>
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>

          <div className={styles.commitBar}>
            <button
              type="button"
              className="goldButton"
              disabled={committing || scanning}
              onClick={() => void commitBatch()}
            >
              {committing ? "Importing Battles…" : `Save ${drafts.length} Battle${drafts.length === 1 ? "" : "s"} to Rankings`}
            </button>
          </div>
        </div>
      )}

      <div className={styles.historyBlock}>
        <h3>Imported Standalone Battles</h3>
        {!history ? (
          <p className={styles.muted}>Loading imported battles…</p>
        ) : !history.length ? (
          <p className={styles.muted}>No standalone screenshot battles imported yet.</p>
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Port</th>
                  <th>Result</th>
                  <th>Matchup</th>
                  <th>Size / Rate</th>
                  <th className={styles.num}>Captains</th>
                  <th>Imported</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {history.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.portName}</strong></td>
                    <td>{b.result}</td>
                    <td>
                      {b.friendlyGuild ?? "BOM"}
                      {b.enemyGuild ? ` vs ${b.enemyGuild}` : ""}
                    </td>
                    <td>
                      {[
                        b.battleSize,
                        b.rate ? rateLabel(b.rate) : null,
                        b.timerHour !== null ? `${String(b.timerHour).padStart(2, "0")}:00` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </td>
                    <td className={styles.num}>
                      {b.allyCount} / {b.enemyCount}
                      {b.unmatchedAllyCount > 0 ? ` (${b.unmatchedAllyCount} without guild)` : ""}
                    </td>
                    <td>{fmt(b.startsAt ?? b.createdAt)}</td>
                    <td>
                      <div className={styles.guildControls}>
                        <Link href={`/dashboard/after-action-reports?battle=${b.id}`} className="outlineButton">
                          Scoreboard
                        </Link>
                        <button
                          type="button"
                          className={styles.resetBtn}
                          disabled={deletingId === b.id}
                          onClick={() => void deleteImported(b.id, b.portName)}
                        >
                          {deletingId === b.id ? "Deleting…" : "Delete"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
