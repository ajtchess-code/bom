"use client";
// Port Battle Officers can change anyone's signup: their three roles, whether they're attending, late, on standby or
// tensioning, and whether they can take the horn or the gold flare. They can also remove the signup altogether.
import { useState } from "react";
import { PB_ROLES } from "@bom/shared";
import { api } from "./helpers";

const STATUS = [
  ["ATTENDING", "Attending"],
  ["LATE", "Running late"],
  ["WAITLIST", "Standby"],
  ["TENSIONING", "Tensioning (not in the battle)"],
] as const;

export function EditSignup({ battleId, signup, name, onClose, onDone }: { battleId: string; signup: any; name: string; onClose: () => void; onDone: (msg: string) => void }) {
  const start: string[] = (signup.ships ?? []).filter((r: string) => (PB_ROLES as readonly string[]).includes(r));
  const [roles, setRoles] = useState<string[]>([start[0] ?? "", start[1] ?? "", start[2] ?? ""]);
  const [status, setStatus] = useState<string>(signup.signup_status ?? "ATTENDING");
  const [late, setLate] = useState<number>(Number(signup.late_minutes || 10));
  const [horn, setHorn] = useState<boolean>(Boolean(signup.horn_capable));
  const [flare, setFlare] = useState<boolean>((signup.flare_capabilities ?? []).includes("Gold Flare"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const out = status === "WAITLIST" || status === "TENSIONING";
  const inFleet = Boolean(signup.confirmed_ship || signup.fleet_pending);

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      onDone(await fn());
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }
  const save = () =>
    run(async () => {
      const chosen = [...new Set(roles.filter(Boolean))];
      if (!chosen.length && !out) throw new Error("Choose at least one role.");
      await api(`/port-battles/${battleId}/signups/${signup.id}`, {
        method: "PUT",
        body: JSON.stringify({ roles: chosen, status, lateMinutes: status === "LATE" ? late : 0, hornCapable: horn, flareCapable: flare }),
      });
      return `${name}'s signup was saved.`;
    });
  const remove = () =>
    run(async () => {
      await api(`/port-battles/${battleId}/signups/${signup.id}`, { method: "DELETE" });
      return `${name}'s signup was removed.`;
    });

  return (
    <div className="modalBackdrop">
      <form
        className="panel pbModal"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Edit signup · {name}</h2>
        <p>Changes show on the board straight away, and {signup.user_id ? "they get a DM about it with the next batch of updates" : "guests aren't messaged"}.</p>
        {[0, 1, 2].map((i) => (
          <label key={i}>
            {["First choice", "Second choice", "Third choice"][i]}
            <select value={roles[i]} disabled={busy} onChange={(e) => setRoles((r) => r.map((x, j) => (j === i ? e.target.value : x)))}>
              <option value="">{i === 0 ? "Choose a role" : "None"}</option>
              {PB_ROLES.map((r) => (
                <option key={r} disabled={roles.some((x, j) => j !== i && x === r)}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Status
          <select value={status} disabled={busy} onChange={(e) => setStatus(e.target.value)}>
            {STATUS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {status === "LATE" && (
          <label>
            Minutes late
            <input type="number" min={1} max={120} value={late} disabled={busy} onChange={(e) => setLate(Number(e.target.value))} />
          </label>
        )}
        {out && inFleet && <p>Moving them to {status === "WAITLIST" ? "Standby" : "Tensioning"} takes them out of the fleet.</p>}
        <label className="checkLine">
          <input type="checkbox" checked={horn} disabled={busy} onChange={(e) => setHorn(e.target.checked)} /> Can take the horn
        </label>
        <label className="checkLine">
          <input type="checkbox" checked={flare} disabled={busy} onChange={(e) => setFlare(e.target.checked)} /> Can take the gold flare
        </label>
        {error && <p role="alert">{error}</p>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button className="goldButton" disabled={busy}>
            Save signup
          </button>
          <button type="button" className="outlineButton" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {confirmRemove ? (
            <button type="button" className="dangerButton" disabled={busy} onClick={() => void remove()}>
              Yes, remove {name}
            </button>
          ) : (
            <button type="button" className="outlineButton" disabled={busy} style={{ marginLeft: "auto" }} onClick={() => setConfirmRemove(true)}>
              Remove signup
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
