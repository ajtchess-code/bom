"use client";
// Port Battles → Alliance: leaders and officers of allied guilds schedule their own battles here.
// Access comes from one Discord role, which admins choose at the bottom of this page.
import { useEffect, useState } from "react";
import { emitToast } from "@/lib/dashboardQoL";
import DiscordOptionsSelect from "../DiscordOptionsSelect";
import { api } from "./helpers";
import styles from "./AllianceScheduling.module.css";




/** Who can schedule Port Battles: BOM's officers and allied leaders, each by one Discord role. Admins only. */
export function SchedulingRoles() {
  const [data, setData] = useState<any>(null),
    [picked, setPicked] = useState<{ managerRoleId: string; roleId: string }>({ managerRoleId: "", roleId: "" }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const load = async (refresh = false) => {
    setBusy(true);
    setError("");
    try {
      const d = await api(`/alliance-scheduler${refresh ? "?refresh=1" : ""}`);
      setData(d);
      if (!refresh) setPicked({ managerRoleId: d.managerRoleId ?? "", roleId: d.roleId ?? "" });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const changed = data && (picked.managerRoleId !== (data.managerRoleId ?? "") || picked.roleId !== (data.roleId ?? ""));
  const picker = (key: "managerRoleId" | "roleId", label: string, none: string, help: string) => (
    <label>
      {label}
      <DiscordOptionsSelect value={picked[key]} onChange={(e) => setPicked((p) => ({ ...p, [key]: e.target.value }))} onRefresh={() => void load(true)} refreshing={busy}>
        <option value="">{none}</option>
        {data[key] && data.rolesAvailable && !data.roles.some((r: any) => r.id === data[key]) && <option value={data[key]}>Deleted role ({data[key]})</option>}
        {data.roles.map((r: any) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </DiscordOptionsSelect>
      <small>{help}</small>
    </label>
  );
  return (
    <section className={styles.card} id="scheduling-roles">
      <h2>Who can schedule port battles</h2>
      {data && (
        <div className={styles.roleGrid}>
          {picker("managerRoleId", "BOM Port Battle officers", "Admins only", "Can schedule, edit and run every battle.")}
          {picker(
            "roleId",
            "Allied leaders and officers",
            "Nobody",
            "Can schedule for allied guilds and manage only the battles they created. They don't need the Alliance role as well.",
          )}
        </div>
      )}
      {data && (
        <p className={styles.muted}>
          Allied guilds: {data.alliedTags.join(", ") || "none yet. Tick Ally on a guild in the Guild Catalogue on Admin → Port Battles"}.
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="goldButton"
        disabled={busy || !changed}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await api("/alliance-scheduler", { method: "PUT", body: JSON.stringify({ managerRoleId: picked.managerRoleId || null, roleId: picked.roleId || null }) });
            setData((d: any) => ({ ...d, managerRoleId: picked.managerRoleId || null, roleId: picked.roleId || null }));
            emitToast("Scheduling roles saved. They apply within two minutes.", { tone: "success" });
          } catch (e: any) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Save roles
      </button>
    </section>
  );
}
