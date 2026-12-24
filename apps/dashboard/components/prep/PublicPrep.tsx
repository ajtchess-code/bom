"use client";
// Public Strategy Hub: the same map planner members use, with no login.
// Plans are saved in the visitor's browser and can be exported as an image or a file.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Port } from "../PrepReviewDashboard";
import { useWorkspaceFullscreen } from "../useWorkspaceFullscreen";
import { Studio, type Board } from "./Studio";
import { readPlan, readShapes, rid, type Shape } from "./drawing";

type Plan = {
  id: string;
  kind: "PREP" | "REVIEW";
  title: string;
  port: string;
  videoUrl: string;
  drawing: Shape[];
  mapDrawing: Shape[];
  tactics: { wind: number };
  updatedAt: string;
};
const STORE = "bom:public-prep";
/** Reads a stored or imported plan from any version. Old squadrons, arcs and zones become drawings on the map. */
function readStored(p: any): Plan {
  const kind = p.kind === "REVIEW" ? "REVIEW" : "PREP",
    map = readPlan(kind === "REVIEW" ? p.mapDrawing : p.drawing, p.tactics);
  return {
    id: String(p.id ?? rid()),
    kind,
    title: String(p.title ?? "Imported plan").slice(0, 80),
    port: String(p.port ?? ""),
    videoUrl: String(p.videoUrl ?? "").slice(0, 500),
    drawing: kind === "REVIEW" ? readShapes(p.drawing) : map.shapes,
    mapDrawing: kind === "REVIEW" ? map.shapes : [],
    tactics: { wind: map.wind },
    updatedAt: String(p.updatedAt ?? new Date().toISOString()),
  };
}
function loadPlans(): Plan[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && typeof p === "object").map(readStored) : [];
  } catch {
    return [];
  }
}
function savePlans(plans: Plan[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(plans));
    return true;
  } catch {
    return false;
  }
}

/** Draws the map and the drawing layer into a PNG and downloads it. */
async function exportImage(root: HTMLElement | null, mapUrl: string | null, name: string) {
  const svg = root?.querySelector("svg[aria-label='Tactical drawing surface']") as SVGSVGElement | null;
  if (!svg) return false;
  // The size of the map pictures.
  const W = 1600,
    H = 1200;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0d1520";
  ctx.fillRect(0, 0, W, H);
  const draw = (src: string) =>
    new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, W, H);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = src;
    });
  if (mapUrl) await draw(mapUrl);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll("image, .psNoExport").forEach((n) => n.remove());
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(W));
  clone.setAttribute("height", String(H));
  clone.setAttribute("font-family", getComputedStyle(svg).fontFamily);
  await draw(
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`,
  );
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `${name.replace(/[^\w-]+/g, "-") || "battle-plan"}.png`;
  a.click();
  return true;
}

export default function PublicPrep({ ports }: { ports: Port[] }) {
  const params = useSearchParams();
  const workspace = useWorkspaceFullscreen();
  const [plans, setPlans] = useState<Plan[]>([]),
    [activeId, setActiveId] = useState<string | null>(null),
    [notice, setNotice] = useState(""),
    [newPort, setNewPort] = useState(ports[0]?.name ?? "");
  useEffect(() => {
    const saved = loadPlans();
    setPlans(saved);
    setActiveId(saved[0]?.id ?? null);
    const want = params.get("port");
    const match = want && ports.find((p) => p.name.toLowerCase() === want.toLowerCase());
    if (match) setNewPort(match.name);
  }, []);
  const plan = plans.find((p) => p.id === activeId) ?? null;
  const port = useMemo(() => ports.find((p) => p.name === plan?.port) ?? null, [ports, plan?.port]);
  const update = (patch: Partial<Plan>) => {
    if (!plan) return;
    const next = plans.map((p) =>
      p.id === plan.id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p,
    );
    setPlans(next);
    if (!savePlans(next)) setNotice("Your browser wouldn't save this plan (private mode or storage full).");
  };
  const create = (kind: "PREP" | "REVIEW") => {
    const p: Plan = {
      id: rid(),
      kind,
      title: `${newPort} ${kind === "PREP" ? "plan" : "review"}`,
      port: newPort,
      videoUrl: "",
      drawing: [],
      mapDrawing: [],
      tactics: { wind: 90 },
      updatedAt: new Date().toISOString(),
    };
    const next = [p, ...plans];
    setPlans(next);
    setActiveId(p.id);
    savePlans(next);
  };
  const remove = (id: string) => {
    if (!confirm("Delete this plan from this browser? This can't be undone.")) return;
    const next = plans.filter((p) => p.id !== id);
    setPlans(next);
    savePlans(next);
    if (activeId === id) setActiveId(next[0]?.id ?? null);
  };
  const download = () => {
    if (!plan) return;
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${plan.title.replace(/[^\w-]+/g, "-")}.bomplan.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.drawing)) throw new Error();
      const read = readStored(raw);
      const p: Plan = {
        ...read,
        id: rid(),
        port: ports.some((x) => x.name === read.port) ? read.port : (ports[0]?.name ?? ""),
        updatedAt: new Date().toISOString(),
      };
      const next = [p, ...plans];
      setPlans(next);
      setActiveId(p.id);
      savePlans(next);
    } catch {
      setNotice("That file isn't a BOM battle plan.");
    }
  };
  const lead = plan && (
    <>
      <input className="prTitle" aria-label="Plan name" value={plan.title} onChange={(e) => update({ title: e.target.value.slice(0, 80) })} />
      <select aria-label="Port" value={plan.port} onChange={(e) => update({ port: e.target.value })}>
        {ports.map((p) => (
          <option key={p.name}>{p.name}</option>
        ))}
      </select>
    </>
  );
  const board: Board | null = plan && { drawing: plan.drawing, map: plan.mapDrawing, wind: plan.tactics.wind };
  return (
    <div
      ref={workspace.ref}
      className={`prepReviewExperience prWorkspaceRoot ppPublic ${workspace.fullscreen ? "prWorkspaceFullscreen" : ""}`}
    >
      {!workspace.fullscreen && (
        <header className="prHero">
          <div>
            <h1>Strategy Hub</h1>
            <p>Plan port battles on the real maps, or review a fight from video. No login needed: your plans save in this browser.</p>
          </div>
        </header>
      )}
      {notice && (
        <div className="notice" onClick={() => setNotice("")}>
          {notice}
        </div>
      )}
      <div className="prLayout">
        {!workspace.fullscreen && <aside className="prSidebar panel">
          <h3>My Plans</h3>
          <label>
            Port
            <select value={newPort} onChange={(e) => setNewPort(e.target.value)}>
              {ports.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} · {p.rate} · {p.size}v{p.size}
                </option>
              ))}
            </select>
          </label>
          <div className="ppNewRow">
            <button type="button" className="primaryButton" onClick={() => create("PREP")}>
              New Battle Plan
            </button>
            <button type="button" className="outlineButton" onClick={() => create("REVIEW")}>
              New VOD Review
            </button>
          </div>
          <ul className="ppPlanList">
            {plans.map((p) => (
              <li key={p.id} className={p.id === activeId ? "active" : ""}>
                <button type="button" onClick={() => setActiveId(p.id)}>
                  <b>{p.title}</b>
                  <small>
                    {p.kind === "PREP" ? "Plan" : "Review"} · {p.port} ·{" "}
                    {new Date(p.updatedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                  </small>
                </button>
                <button
                  type="button"
                  className="ppDel"
                  aria-label={`Delete ${p.title}`}
                  onClick={() => remove(p.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {!plans.length && <p className="muted">No plans yet. Pick a port and start one.</p>}
          <label className="ppImport">
            Open a plan file
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => upload(e.target.files?.[0])}
            />
          </label>
          <p className="muted ppNote">
            Plans are stored only in this browser. Download a plan file to share it or move it to another
            device.
          </p>
        </aside>}
        <section className="panel prToolPanel">
          {!plan ? (
            <div className="ppEmpty">
              <h2>Start a Plan</h2>
              <p>
                Choose a port, then press New Battle Plan. Place ships, draw arrows and lines, set the wind and
                mark towers.
              </p>
            </div>
          ) : (
            <>
              {!workspace.fullscreen && (
                <div className="ppPlanHead">
                  {lead}
                  <button type="button" onClick={() => exportImage(workspace.ref.current, port?.mapUrl ?? null, plan.title)}>
                    Save as Image
                  </button>
                  <button type="button" onClick={download}>
                    Download Plan File
                  </button>
                </div>
              )}
              {plan.kind === "REVIEW" && !workspace.fullscreen && (
                <label className="prReviewUrl">
                  Video link
                  <input
                    value={plan.videoUrl}
                    onChange={(e) => update({ videoUrl: e.target.value.slice(0, 500) })}
                    placeholder="YouTube or a direct video file"
                  />
                </label>
              )}
              <Studio
                planId={plan.id}
                board={board!}
                onBoard={(b) => update({ drawing: b.drawing, mapDrawing: b.map, tactics: { wind: b.wind } })}
                mapUrl={port?.mapUrl ?? null}
                port={plan.port}
                video={plan.kind === "REVIEW" ? { url: plan.videoUrl } : undefined}
                fullscreen={workspace.fullscreen}
                onFullscreen={() => void workspace.toggle()}
                lead={lead}
                actions={
                  <button type="button" onClick={() => exportImage(workspace.ref.current, port?.mapUrl ?? null, plan.title)}>
                    Save as Image
                  </button>
                }
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
