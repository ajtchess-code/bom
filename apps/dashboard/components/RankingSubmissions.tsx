"use client";
import { useState, useEffect } from "react";
import { api, base, fmt } from "./port-battles/helpers";
import styles from "./RankingsDashboard.module.css";

const path = "/rankings/submissions";
const regionNames = { NA: "North America", EU: "Europe", AS: "Asia" };
export default function RankingSubmissions({ reload }: { reload: () => Promise<void> }) {
  const [data, setData] = useState<any>(null),
    [selected, setSelected] = useState<any>(null),
    [scan, setScan] = useState<any>(null);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    const load = () =>
      api(path, { signal: ac.signal })
        .then(setData)
        .catch((e) => {
          if (!ac.signal.aborted) setError(e.message);
        });
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      ac.abort();
      clearInterval(timer);
    };
  }, []);
  async function review(action: string) {
    if (
      action !== "scan" &&
      !window.confirm(
        action === "approve"
          ? "Approve these screenshots and publish eligible captains in this region?"
          : "Reject this submission and remove the pending images?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await api(path + "/" + selected.id + "/" + action, {
        method: "POST",
        body: JSON.stringify({
          region: selected.region,
          port: selected.port,
          startsAt: selected.starts_at,
          left: selected.left_tag,
          right: selected.right_tag,
        }),
      });
      if (action === "scan") {
        setScan(result);
        return;
      }
      setSelected(null);
      setData(await api(path));
      await reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" aria-label="Website submissions">
      <button className="outlineButton" onClick={() => setOpen(!open)} aria-expanded={open}>
        Website submissions ({data?.items?.length ?? 0})
      </button>
      {error && <p role="alert">{error}</p>}
      {open && data && (
        <>
          <p>
            Review one battle per submission. Verify the region, time, guilds and every row before approving. Only North American
            results appear internally.
          </p>
          <select
            disabled={busy}
            aria-label="Pending submissions"
            value={selected?.id ?? ""}
            onChange={(e) => {
              setSelected(data.items.find((x: any) => x.id === e.target.value));
              setScan(null);
              setError("");
            }}
          >
            <option value="">{data.items.length ? "Choose a battle" : "Queue empty"}</option>
            {data.items.map((r: any) => (
              <option key={r.id} value={r.id}>
                {r.region} · {r.port} · {r.left_tag} vs {r.right_tag} · {fmt(r.starts_at)}
              </option>
            ))}
          </select>
          {selected && (
            <>
              <div className={styles.headControls}>
                <label>
                  Region
                  <select value={selected.region} onChange={(e) => setSelected({ ...selected, region: e.target.value })}>
                    {Object.entries(regionNames).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Port
                  <input
                    value={selected.port}
                    maxLength={80}
                    onChange={(e) => setSelected({ ...selected, port: e.target.value })}
                  />
                </label>
                <label>
                  Battle time (UTC)
                  <input
                    type="datetime-local"
                    value={selected.starts_at.slice(0, 16)}
                    onChange={(e) => setSelected({ ...selected, starts_at: e.target.value + "Z" })}
                  />
                </label>
                {["left_tag", "right_tag"].map((k, i) => (
                  <label key={k}>
                    {i ? "Right guild" : "Left guild"}
                    <select
                      value={data.tags.includes(selected[k]) ? selected[k] : ""}
                      onChange={(e) => setSelected({ ...selected, [k]: e.target.value })}
                    >
                      <option value="">Choose external guild</option>
                      {data.tags.map((g: string) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {selected.images.map((id: string, i: number) => (
                <a key={id} href={base + path + "/image/" + id} target="_blank" rel="noreferrer">
                  <img
                    src={base + path + "/image/" + id}
                    alt={"View submitted screenshot " + (i + 1)}
                    style={{ maxWidth: "100%", maxHeight: 520 }}
                  />
                </a>
              ))}
              {scan && (!scan.complete || !scan.preview?.left.length || !scan.preview?.right.length) && (
                <p role="alert">Could not verify both fleets. Check for unrelated or incomplete screenshots.</p>
              )}
              {scan?.preview && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  {["left", "right"].map((side) => (
                    <div key={side}>
                      <strong>{selected[side + "_tag"]}</strong>
                      {scan.preview[side].map((r: any) => (
                        <p key={r.ignKey}>
                          {r.ign} · {r.damage.toLocaleString()} damage · {r.kills}/{r.deaths}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              <div className={styles.headControls}>
                <button disabled={busy} onClick={() => void review("scan")}>
                  {busy ? "Working…" : "Scan screenshots"}
                </button>
                <button
                  className="goldButton"
                  disabled={
                    busy ||
                    !scan?.complete ||
                    !scan?.preview?.left.length ||
                    !scan?.preview?.right.length ||
                    ![selected.left_tag, selected.right_tag].every((t) => data.tags.includes(t))
                  }
                  onClick={() => void review("approve")}
                >
                  Approve battle
                </button>
                <button disabled={busy} onClick={() => void review("reject")}>
                  Reject
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
