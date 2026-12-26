"use client";
import MisfitPreview from "./MisfitPreview";
import { useEffect, useState } from "react";
async function api(battleId: string, init: RequestInit = {}) {
  const r = await fetch(`/api/internal/wosb/port-battles/${battleId}/invitations`, {
    ...init,
    headers: { "content-type": "application/json" },
    cache: "no-store",
  });
  const b = await r.json();
  if (!r.ok) throw new Error(b.error ?? "Request failed");
  return b;
}
export default function PortBattleInvitations({ battleId }: { battleId: string }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<any>(null),
    [selected, setSelected] = useState<string[]>([]),
    [channel, setChannel] = useState("dm"),
    [sending, setSending] = useState(false),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  async function load() {
    setBusy(true);
    try {
      setData(await api(battleId));
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setOpen(false);
    setData(null);
    setSelected([]);
    setNotice("");
  }, [battleId]);
  useEffect(() => {
    if (!open) {
      setChannel("dm");
      setSelected([]);
      return;
    }
    void load();
    const t = setInterval(() => void load(), 10000);
    return () => clearInterval(t);
  }, [open, battleId]);
  const dm = (m: any) => channel !== "push" && !m.signedUp && !m.invitation;
  const push = (m: any) =>
    channel !== "dm" &&
    !m.signedUp &&
    m.pushEnabled &&
    !m.pushStatus &&
    Date.parse(data.battle.starts_at) > Date.now();
  const available = (m: any) => dm(m) || push(m);
  const recipients = (data?.members ?? []).filter((m: any) => selected.includes(m.userId) && available(m));
  const nDM = recipients.filter(dm).length,
    nPush = recipients.filter(push).length;
  const shown = (data?.members ?? []).filter((m: any) =>
    `${m.name} ${m.username} ${m.ships.join(" ")}`.toLowerCase().includes(query.toLowerCase()),
  );
  async function send() {
    if (
      sending ||
      !recipients.length ||
      !window.confirm(
        "Send " +
          nDM +
          " Discord DMs and push invitations to " +
          nPush +
          " members for " +
          data.battle.port_name +
          "?",
      )
    )
      return;
    setSending(true);
    try {
      const r = await api(battleId, {
        method: "POST",
        body: JSON.stringify({ userIds: recipients.map((m: any) => m.userId), channel }),
      });
      setSelected([]);
      setNotice(`${r.dm} DMs and ${r.push} push invitations queued. ${r.skipped} members skipped.`);
      setData(await api(battleId));
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="pbInvitations">
      <button type="button" className="outlineButton" onClick={() => setOpen(!open)}>
        {open ? "Close Invitations" : "Invite Members"}
      </button>
      {open && (
        <section className="panel" aria-label="Port Battle invitations">
          <h2>Invite Server Members</h2>
          <p>
            Send an optional invitation for this battle. The DM includes the battle time, a relative
            countdown, and signup with saved ships. Closed DMs are reported below.
          </p>
          <label>
            Send via
            <select
              value={channel}
              disabled={sending}
              onChange={(e) => {
                setChannel(e.target.value);
                setSelected([]);
                setNotice("");
              }}
            >
              <option value="dm">Discord DM</option>
              <option value="push">Misfit push</option>
              <option value="both">Discord DM + Misfit push</option>
            </select>
          </label>
          {channel !== "dm" && data && (
            <>
              <MisfitPreview battle={data.battle} />
              <p>
                Push goes to opted-in devices only. Tapping opens this battle. Accepted means the push service
                accepted the request. It does not confirm the member saw it.
              </p>
            </>
          )}
          <label>
            Find Members
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, username, or ship"
            />
          </label>
          {notice && <p role="status">{notice}</p>}
          <div className="controlRow">
            <button
              disabled={sending || busy}
              onClick={() =>
                setSelected(
                  shown
                    .filter(available)
                    .slice(0, 300)
                    .map((m: any) => m.userId),
                )
              }
            >
              Select Shown · Up to 300
            </button>
            <button disabled={sending || busy} onClick={() => setSelected([])}>
              Clear Selection
            </button>
            <button
              className="goldButton"
              disabled={sending || busy || !recipients.length || data?.battle?.status !== "OPEN"}
              onClick={() => void send()}
            >
              Review &amp; Send · {nDM} DMs · {nPush} push recipients
            </button>
          </div>
          <div className="invitationMembers">
            {shown.map((m: any) => (
              <label className="invitationMember" key={m.userId}>
                <input
                  type="checkbox"
                  checked={selected.includes(m.userId)}
                  disabled={
                    sending ||
                    busy ||
                    !available(m) ||
                    (!selected.includes(m.userId) && selected.length >= 300)
                  }
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, m.userId] : selected.filter((id) => id !== m.userId),
                    )
                  }
                />
                <span>
                  <b>{m.name}</b>
                  <small>
                    @{m.username} · {m.ships.join(", ") || "No saved ships for this rate"}
                  </small>
                </span>
                <span>
                  {m.signedUp ? "Signed Up" : "DM · " + (m.invitation?.status ?? "Not invited")}
                  <small>Push · {m.pushStatus ?? (m.pushEnabled ? "Enabled" : "Off")}</small>
                  {m.invitation?.error && <small>{m.invitation.error}</small>}
                </span>
              </label>
            ))}
          </div>
          {!data && busy && (
            <p className="uiLoading" role="status">
              Loading Server Members…
            </p>
          )}
          <p>
            Invitations are sent only when you press Send. Each member receives at most one invitation per
            channel per battle. Failed deliveries are not retried automatically.
          </p>
        </section>
      )}
    </div>
  );
}
