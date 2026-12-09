"use client";
// Port Battles → Alliance: leaders and officers of allied guilds schedule their own battles here.
// Access comes from one Discord role, which admins choose at the bottom of this page.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { portBattleSignupGuildTags } from "@bom/shared";
import { emitToast } from "@/lib/dashboardQoL";
import BattleHourButtons from "../BattleHourButtons";
import CancelPortBattle from "../CancelPortBattle";
import DiscordOptionsSelect from "../DiscordOptionsSelect";
import AllianceWebhooks from "./AllianceWebhooks";
import { GuildSelector, ManageBattleModal } from "./BattleForms";
import { api, fmt, gameSelectionToIso, rateLabel, shiftedLocalDate } from "./helpers";
import styles from "./AllianceScheduling.module.css";

type Props = {
  initialBattles: any[];
  config: any;
  admin: boolean;
  officer: boolean;
  schedulerTags: string[];
  viewerId: string;
};
const same = (a: unknown, b: unknown) => String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase();

export default function AllianceScheduling({ initialBattles, config, admin, officer, schedulerTags, viewerId }: Props) {
  const guilds: any[] = config.guilds ?? [];
  const allied = useMemo(() => portBattleSignupGuildTags(guilds).filter((t) => !same(t, "BOM")), [guilds]);
  const tags = officer ? allied : schedulerTags;
  const [battles, setBattles] = useState(initialBattles);
  const [editing, setEditing] = useState<any>(null);
  const alliedBattles = battles.filter((b) => !same(b.signup_guild ?? "BOM", "BOM"));
  const reload = () => api("/port-battles").then(setBattles);

  return (
    <div className={styles.page}>
      <header className="pageHeading">
        <div>
          <h1>Alliance battles</h1>
          <p>Leaders and officers of allied guilds schedule and run their own Port Battles here.</p>
        </div>
      </header>

      <div className={styles.columns}>
        {tags.length ? (
          <ScheduleForm tags={tags} guilds={guilds} config={config} onScheduled={reload} />
        ) : (
          <section className={styles.card}>
            <h2>{officer ? "No allied guilds yet" : "You don't have scheduling access"}</h2>
            <p>
              {officer ? (
                <>
                  Mark a guild as an ally in <Link href="/dashboard/admin/port-battles">Port Battle setup</Link> and it will
                  appear here.
                </>
              ) : (
                "Scheduling is open to allied leaders and officers with the alliance scheduler role in Discord. Ask a BOM officer for it, then reload this page."
              )}
            </p>
          </section>
        )}

        <section className={styles.card} aria-labelledby="allied-upcoming">
          <h2 id="allied-upcoming">On the schedule</h2>
          {!alliedBattles.length && <p className={styles.muted}>No allied battles are scheduled.</p>}
          <ul className={styles.list}>
            {alliedBattles.map((b) => {
              const mine = officer || (String(b.created_by) === viewerId && tags.some((t) => same(t, b.signup_guild)));
              return (
                <li key={b.id}>
                  <div className={styles.battle}>
                    <span className={styles.tag}>{b.signup_guild}</span>
                    <div>
                      <b>{b.port_name}</b>
                      <span>
                        {b.attacker} vs {b.defender}
                      </span>
                      <small>
                        {fmt(b.starts_at)} · {rateLabel(b.rate)} · {b.team_size}v{b.team_size}
                        {b.status === "CLOSED" ? " · signups closed" : ""}
                      </small>
                    </div>
                  </div>
                  <div className={styles.rowActions}>
                    <Link className="outlineButton" href={`/dashboard/port-battles?battle=${b.id}`}>
                      {mine ? "Open roster" : "View and sign up"}
                    </Link>
                    {mine && (
                      <>
                        <button
                          type="button"
                          className="outlineButton"
                          onClick={() =>
                            void api(`/port-battles/${b.id}`)
                              .then((d) => setEditing({ ...d.battle, review: d.review ?? undefined }))
                              .catch((e) => emitToast(e.message, { tone: "error" }))
                          }
                        >
                          Edit
                        </button>
                        <CancelPortBattle
                          battle={b}
                          onChanged={() => {
                            emitToast("Battle cancelled.", { tone: "success" });
                            void reload();
                          }}
                        />
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {(tags.length > 0 || officer) && <AllianceWebhooks tags={tags} />}

      {admin && <SchedulingRoles />}

      {editing && (
        <ManageBattleModal
          battle={editing}
          ports={config.ports ?? []}
          guilds={guilds}
          gameTimeOffsetMinutes={Number(config.gameTimeOffsetMinutes ?? 60)}
          allowOwnerChange={officer}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            try {
              await api(`/port-battles/${editing.id}`, {
                method: "PATCH",
                body: JSON.stringify({ ...v, revision: editing.revision }),
              });
              setEditing(null);
              await reload();
              emitToast("Battle updated.", { tone: "success" });
            } catch (e: any) {
              emitToast(e.message, { tone: "error", duration: 8000 });
            }
          }}
        />
      )}
    </div>
  );
}

function ScheduleForm({
  tags,
  guilds,
  config,
  onScheduled,
}: {
  tags: string[];
  guilds: any[];
  config: any;
  onScheduled: () => Promise<void>;
}) {
  const ports: any[] = config.ports ?? [];
  const offset = Number(config.gameTimeOffsetMinutes ?? 60);
  const [guild, setGuild] = useState(tags.length === 1 ? tags[0] : ""),
    [portName, setPortName] = useState(""),
    [attacker, setAttacker] = useState(tags.length === 1 ? tags[0] : ""),
    [defender, setDefender] = useState(""),
    [date, setDate] = useState(() => shiftedLocalDate(1)),
    [hour, setHour] = useState(19),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const port = ports.find((p) => p.name === portName);
  const startsAt = date ? gameSelectionToIso(date, hour, offset) : "";
  // The viewer's own clock is only known in the browser.
  const [local, setLocal] = useState("");
  useEffect(() => {
    setLocal(
      startsAt
        ? new Date(startsAt).toLocaleString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
          })
        : "",
    );
  }, [startsAt]);

  return (
    <form
      className={styles.card}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await api("/port-battles", {
            method: "POST",
            body: JSON.stringify({ signupGuild: guild, portName, attacker, defender, startsAt }),
          });
          await onScheduled();
          emitToast(`${portName} is on the schedule for ${guild}.`, { tone: "success" });
          setPortName("");
          setDefender("");
        } catch (err: any) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Schedule a battle</h2>
      <label>
        Your guild
        <select
          required
          value={guild}
          onChange={(e) => {
            if (!attacker || same(attacker, guild)) setAttacker(e.target.value);
            setGuild(e.target.value);
          }}
        >
          <option value="">Choose your guild</option>
          {tags.map((t) => {
            const name = guilds.find((g) => same(g.tag, t))?.name;
            return (
              <option key={t} value={t}>
                {t}
                {name && !same(name, t) ? ` · ${name}` : ""}
              </option>
            );
          })}
        </select>
        <small>Signups open under this guild. BOM and allied captains can join.</small>
      </label>
      <label>
        Port
        <select required value={portName} onChange={(e) => setPortName(e.target.value)}>
          <option value="">Choose a port</option>
          {ports.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name} · {rateLabel(p.rate)} · {p.size}v{p.size}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.sides}>
        <GuildSelector label="Attacker" value={attacker} onChange={setAttacker} guilds={guilds} />
        <GuildSelector label="Defender" value={defender} onChange={setDefender} guilds={guilds} />
      </div>
      <label>
        In-game date
        <input type="date" required min={shiftedLocalDate()} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className={styles.field}>
        <span>In-game hour</span>
        <BattleHourButtons value={hour} onChange={setHour} />
      </div>
      <p className={styles.when} aria-live="polite">
        {local ? (
          <>
            Starts <b>{local}</b> on your clock{port ? `, ${port.size}v${port.size} at ${rateLabel(port.rate)}` : ""}.
          </>
        ) : (
          "Choose a date to see the start time on your clock."
        )}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <button className="goldButton" disabled={busy || !guild || !portName || !attacker || !defender || !date}>
        {busy ? "Scheduling…" : "Schedule battle"}
      </button>
    </form>
  );
}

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
