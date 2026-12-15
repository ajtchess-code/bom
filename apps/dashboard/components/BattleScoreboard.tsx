"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./port-battles/helpers";
import styles from "./BattleScoreboard.module.css";

type ScoreboardRow = {
  id: string;
  side: "ALLY" | "ENEMY";
  ign: string;
  ignKey: string;
  discordUserId: string | null;
  playerKey: string;
  discordName: string | null;
  username: string | null;
  guildTag: string | null;
  rankInSide: number;
  xp: number;
  damage: number;
  kills: number;
  deaths: number;
  shipName: string | null;
  shipRate: number | null;
  fleetRole: string | null;
  isReporter: boolean;
  isFleetAdmiral: boolean;
  matchMethod: string;
};

type MemberOption = { userId: string; name: string; username: string | null; captainName: string | null };

const fmtNum = (n: number) => Number(n || 0).toLocaleString();
const fmtDmg = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export default function BattleScoreboard({ battleId, refreshKey = 0 }: { battleId: string; refreshKey?: number }) {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [linkingRow, setLinkingRow] = useState<ScoreboardRow | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [selectedUid, setSelectedUid] = useState("");
  const [guestName, setGuestName] = useState("");
  const [linkGuildTag, setLinkGuildTag] = useState("");

  const reqIdRef = useRef(0);

  const load = useCallback(() => {
    const id = ++reqIdRef.current;
    return api(`/port-battles/${battleId}/aar/scoreboard`)
      .then((d) => {
        if (reqIdRef.current !== id) return;
        setData(d);
        setError("");
      })
      .catch((e) => {
        if (reqIdRef.current !== id) return;
        setError(e.message);
      });
  }, [battleId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (data?.meta?.status !== "processing") return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [data?.meta?.status, load]);

  async function openLink(row: ScoreboardRow) {
    setLinkingRow(row);
    setMemberSearch(row.ign);
    setSelectedUid("");
    setGuestName("");
    setLinkGuildTag(row.guildTag ?? "");
    if (!members.length) {
      try {
        const res = await api("/rankings/unmatched");
        setMembers(res.members ?? []);
      } catch {}
    }
  }

  async function submitLink(e: React.FormEvent) {
    e.preventDefault();
    if (!linkingRow) return;
    setBusy(true);
    setError("");
    try {
      await api("/rankings/link", {
        method: "POST",
        body: JSON.stringify({
          ign: linkingRow.ign,
          side: linkingRow.side,
          ...(selectedUid ? { discordUserId: selectedUid } : guestName.trim() ? { guestName: guestName.trim() } : {}),
          ...(linkGuildTag.trim() ? { guildTag: linkGuildTag.trim().toUpperCase() } : {}),
        }),
      });
      setNotice(`Linked ${linkingRow.ign} across all battles.`);
      setLinkingRow(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function rescan() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await api(`/port-battles/${battleId}/aar/rescan`, { method: "POST", body: "{}" });
      setNotice(r.status === "parsed" ? `Parsed ${r.allyCount} friendly and ${r.enemyCount} enemy captains.` : `Scan status: ${r.status}`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function flipSides() {
    setBusy(true);
    setError("");
    try {
      await api(`/port-battles/${battleId}/aar/flip-sides`, { method: "POST", body: "{}" });
      setNotice("Swapped friendly & enemy sides.");
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateShip(statId: string, shipName: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/port-battles/${battleId}/aar/player/${statId}`, {
        method: "PATCH",
        body: JSON.stringify({ shipName: shipName || null }),
      });
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!data && !error) return null;
  const meta = data?.meta;
  const officer = Boolean(data?.officer);
  const allyRows: ScoreboardRow[] = data?.allyRows ?? [];
  const enemyRows: ScoreboardRow[] = data?.enemyRows ?? [];
  const shipOptions: { name: string; rate: number | null }[] = data?.shipOptions ?? [];

  const q = memberSearch.trim().toLowerCase();
  const filteredMembers = q
    ? members.filter((m) => `${m.name} ${m.username ?? ""} ${m.captainName ?? ""}`.toLowerCase().includes(q)).slice(0, 25)
    : members.slice(0, 25);

  const renderSide = (title: string, rows: ScoreboardRow[], isAlly: boolean) => (
    <div className={styles.side}>
      <div className={styles.sideHead}>
        <span>{title}</span>
        <span>{rows.length} captains</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>#</th>
              <th>Captain</th>
              <th>Ship</th>
              <th className={styles.num}>XP</th>
              <th className={styles.num}>Damage</th>
              <th className={styles.num}>K / D</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-reporter={r.isReporter || undefined}>
                <td>{r.rankInSide}</td>
                <td>
                  <div className={styles.playerCell}>
                    <span className={styles.playerName}>
                      {r.guildTag && <small>[{r.guildTag}]</small>}
                      {r.ign}
                      {r.isFleetAdmiral && <span className={styles.admiralTag}>Fleet Admiral</span>}
                      {isAlly && !r.discordUserId && r.matchMethod === "unmatched" && (
                        <span className={styles.unlinkedTag}>Unlinked</span>
                      )}
                      {officer && (
                        <button type="button" className={`outlineButton ${styles.inlineBtn}`} onClick={() => void openLink(r)}>
                          {r.discordUserId ? "Relink" : "Link"}
                        </button>
                      )}
                    </span>
                    {r.discordName && r.discordName.toLowerCase() !== r.ign.toLowerCase() && (
                      <span className={styles.sub}>Discord: {r.discordName}</span>
                    )}
                    {r.fleetRole && <span className={styles.sub}>{r.fleetRole}</span>}
                  </div>
                </td>
                <td>
                  {officer ? (
                    <select
                      className={styles.shipSelect}
                      aria-label={`Ship for ${r.ign}`}
                      disabled={busy}
                      value={r.shipName ?? ""}
                      onChange={(e) => void updateShip(r.id, e.target.value)}
                    >
                      <option value="">{r.shipRate ? `Rate ${r.shipRate}` : "—"}</option>
                      {r.shipName && !shipOptions.some((s) => s.name === r.shipName) && (
                        <option value={r.shipName}>{r.shipName}</option>
                      )}
                      {shipOptions.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name}
                          {s.rate ? ` (R${s.rate})` : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span>{r.shipName ?? (r.shipRate ? `Rate ${r.shipRate}` : "—")}</span>
                  )}
                </td>
                <td className={styles.num}>{fmtNum(r.xp)}</td>
                <td className={styles.num} title={fmtNum(r.damage)}>
                  {fmtDmg(r.damage)}
                </td>
                <td className={styles.num}>
                  {r.kills} / {r.deaths}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <section className={styles.wrap} aria-label="Battle Scoreboard">
      <div className={styles.head}>
        <div>
          <h3>Extracted Battle Scoreboard</h3>
          <div className={styles.badges}>
            {meta ? (
              <>
                <span
                  className={styles.pill}
                  data-tone={
                    meta.status === "parsed" ? (meta.unmatchedAllyCount > 0 ? "warn" : "ok") : meta.status === "error" ? "err" : undefined
                  }
                >
                  {meta.status === "parsed"
                    ? meta.unmatchedAllyCount > 0
                      ? `Parsed · ${meta.unmatchedAllyCount} unlinked`
                      : "Parsed"
                    : meta.status === "processing"
                      ? "Scanning screenshots…"
                      : meta.status === "error"
                        ? "Scan failed"
                        : "No scoreboard"}
                </span>
                {meta.battleSize && <span className={styles.pill}>{meta.battleSize}</span>}
                {meta.enemyGuild && <span className={styles.pill}>vs {meta.enemyGuild}</span>}
                {meta.enemyFaction && <span className={styles.pill}>{meta.enemyFaction}</span>}
                {meta.timerHour !== null && meta.timerHour !== undefined && (
                  <span className={styles.pill}>{String(meta.timerHour).padStart(2, "0")}:00 timer</span>
                )}
                {meta.topMedal && <span className={styles.pill}>{meta.topMedal}</span>}
                {meta.rewards?.gold ? <span className={styles.pill}>{fmtNum(meta.rewards.gold)} Gold</span> : null}
                {meta.rewards?.warPoints ? <span className={styles.pill}>{fmtNum(meta.rewards.warPoints)} WP</span> : null}
              </>
            ) : (
              <span className={styles.pill}>Waiting for scoreboard screenshots</span>
            )}
          </div>
        </div>
        {officer && (
          <div className={styles.actions}>
            <button type="button" className="outlineButton" disabled={busy} onClick={() => void rescan()}>
              {busy ? "Scanning…" : "Scan screenshots"}
            </button>
            {meta?.status === "parsed" && (
              <button type="button" className="outlineButton" disabled={busy} onClick={() => void flipSides()}>
                Flip sides
              </button>
            )}
          </div>
        )}
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {notice && <p className={styles.muted} role="status">{notice}</p>}
      {meta?.error && <p className={styles.error}>{meta.error}</p>}

      {linkingRow && (
        <div className={styles.linkBox}>
          <strong>
            Link captain “{linkingRow.ign}” ({linkingRow.side === "ALLY" ? "Friendly" : "Enemy"})
          </strong>
          <form onSubmit={submitLink}>
            <label>
              Search Discord member
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search Discord name…"
              />
            </label>
            <label>
              Discord member
              <select value={selectedUid} onChange={(e) => setSelectedUid(e.target.value)}>
                <option value="">Select Discord member…</option>
                {filteredMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.captainName ? `${m.captainName} (${m.name})` : m.name}
                    {m.username ? ` · @${m.username}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Or guest name
              <input
                type="text"
                value={guestName}
                onChange={(e) => {
                  setGuestName(e.target.value);
                  if (e.target.value) setSelectedUid("");
                }}
                placeholder="Non-Discord ally"
              />
            </label>
            <label>
              Guild tag
              <input
                type="text"
                maxLength={12}
                value={linkGuildTag}
                onChange={(e) => setLinkGuildTag(e.target.value)}
                placeholder="e.g. BOM, DED"
              />
            </label>
            <button type="submit" className="goldButton" disabled={busy || (!selectedUid && !guestName.trim() && !linkGuildTag.trim())}>
              Save link
            </button>
            <button type="button" className="outlineButton" onClick={() => setLinkingRow(null)}>
              Cancel
            </button>
          </form>
        </div>
      )}

      {allyRows.length > 0 || enemyRows.length > 0 ? (
        <div className={styles.cols}>
          {renderSide("Friendly Fleet", allyRows, true)}
          {renderSide(`Enemy Fleet${meta?.enemyGuild ? ` (${meta.enemyGuild})` : ""}`, enemyRows, false)}
        </div>
      ) : (
        <p className={styles.muted}>
          {meta?.status === "processing"
            ? "Reading uploaded screenshots with AI vision…"
            : "No scoreboard rows extracted yet. Upload battle result screenshots above to populate Rankings."}
        </p>
      )}
    </section>
  );
}
