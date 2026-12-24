"use client";
// Battle Prep and VOD Review for members. Both open in the same drawing studio (prep/Studio.tsx).
// A prep is temporary until its owner presses Save; the API removes what isn't saved.
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { askForClip, replayId } from "./ReplayCopy";
import ReviewBookmarks from "./ReviewBookmarks";
import { useWorkspaceFullscreen } from "./useWorkspaceFullscreen";
import { Studio, emptyBoard, type Board } from "./prep/Studio";
import { readPlan, readShapes } from "./prep/drawing";

export type Kind = "PREP" | "REVIEW";
export type Port = {
  name: string;
  rate: string;
  size: number;
  mapFile: string | null;
  mapUrl: string | null;
  archivedMap: boolean;
};
type Summary = {
  id: string;
  kind: Kind;
  title: string;
  port_name: string;
  video_url: string | null;
  saved: boolean;
  mine: boolean;
  owner_name: string | null;
  updated_at: string;
};
type Session = {
  id: string;
  kind: Kind;
  title: string;
  port_name: string;
  video_url: string | null;
  version: number;
  saved: boolean;
  created_by: string;
  drawing: unknown;
  map_drawing: unknown;
  view_state: Record<string, unknown>;
};
type Props = {
  initialKind?: Kind;
  initialPorts: Port[];
  initialSessions: Summary[];
  me: string;
  limit: number;
};

async function api(path: string, init: RequestInit = {}) {
  const h = new Headers(init.headers);
  if (init.body) h.set("content-type", "application/json");
  const r = await fetch(`/api/internal/prep-review${path}`, { ...init, headers: h, cache: "no-store" });
  const text = await r.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { error: text };
  }
  if (!r.ok)
    throw Object.assign(new Error(body?.message ?? body?.error ?? `Request failed (${r.status})`), {
      status: r.status,
      body,
    });
  return body;
}
const day = (v: string) => new Date(v).toLocaleDateString(undefined, { dateStyle: "medium" });

/** The drawings of a stored session, whatever version saved them. */
function boardOf(s: Session): Board {
  const tactics = s.view_state?.tactics;
  if (s.kind === "PREP") {
    const p = readPlan(s.drawing, tactics);
    return { drawing: p.shapes, map: [], wind: p.wind };
  }
  const p = readPlan(s.map_drawing, tactics);
  return { drawing: readShapes(s.drawing), map: p.shapes, wind: p.wind };
}

export default function PrepReviewDashboard({ initialPorts: ports, initialSessions, initialKind: kind = "PREP", me, limit }: Props) {
  const workspace = useWorkspaceFullscreen();
  const params = useSearchParams();
  const prep = kind === "PREP";
  const [sessions, setSessions] = useState(initialSessions),
    [session, setSession] = useState<Session | null>(null),
    [board, setBoard] = useState<Board>(emptyBoard),
    [changed, setChanged] = useState(false),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [newPort, setNewPort] = useState(ports[0]?.name ?? "Aruba"),
    [newTitle, setNewTitle] = useState(""),
    [newVideo, setNewVideo] = useState("");
  const mine = session?.created_by === me,
    temporary = Boolean(session && prep && !session.saved),
    port = ports.find((p) => p.name === session?.port_name);

  // Saves run one after another, each with the version the one before it returned.
  const version = useRef(0),
    line = useRef<Promise<unknown>>(Promise.resolve()),
    edits = useRef(0),
    openId = useRef<string | null>(null);

  function adopt(s: Session) {
    version.current = s.version;
    openId.current = s.id;
    setSession(s);
    setBoard(boardOf(s));
    setChanged(false);
    // The address opens the same session again, and works as a link for others.
    window.history.replaceState(null, "", `${window.location.pathname}?session=${s.id}`);
  }
  /** Back to the list. A temporary prep still waiting to be stored goes out first. */
  function close() {
    if (session && temporary && mine && changed) void put(session, true).catch(() => {});
    else if (session && changed && !temporary && !confirm("Leave without saving your changes?")) return;
    void line.current.then(refresh).catch(() => {});
    openId.current = null;
    setSession(null);
    setChanged(false);
    window.history.replaceState(null, "", window.location.pathname);
  }
  const touch = () => {
    edits.current++;
    setChanged(true);
  };
  const patch = (p: Partial<Session>) => {
    setSession((s) => (s ? { ...s, ...p } : s));
    touch();
  };
  const refresh = async () => setSessions((await api("/bootstrap")).sessions ?? []);
  async function attempt(run: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await run();
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }
  const content = (s: Session) => ({
    title: s.title,
    portName: s.port_name,
    videoUrl: s.video_url,
    drawing: board.drawing,
    mapDrawing: board.map,
    viewState: { ...s.view_state, tactics: { wind: board.wind } },
  });
  function put(s: Session, draft: boolean) {
    const at = edits.current,
      body = content(s);
    const next = line.current.then(async () => {
      const r: Session = await api(`/sessions/${s.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...body, version: version.current, draft }),
      });
      if (openId.current !== s.id) return;
      version.current = r.version;
      setSession((v) => (v?.id === s.id ? { ...v, version: r.version, saved: r.saved } : v));
      if (edits.current === at) setChanged(false);
    });
    line.current = next.catch(() => {});
    return next;
  }

  const open = (id: string) => attempt(async () => adopt(await api(`/sessions/${id}`)));
  const create = () =>
    attempt(async () => {
      adopt(
        await api("/sessions", {
          method: "POST",
          body: JSON.stringify({ kind, portName: newPort, title: newTitle || undefined, videoUrl: prep ? null : newVideo }),
        }),
      );
      setNewTitle("");
      setNewVideo("");
      await refresh();
    });
  /** From a Misfit Replay link: the review that already uses this clip, or a new one. */
  function openClip(clip: string) {
    const known = initialSessions.find((s) => s.kind === "REVIEW" && replayId(s.video_url ?? "") === clip);
    if (known) return open(known.id);
    return attempt(async () => {
      const r = await askForClip(clip);
      if (!r.ok || !r.video) throw Error(r.error ?? "This clip could not be opened.");
      adopt(
        await api("/sessions", {
          method: "POST",
          body: JSON.stringify({ kind: "REVIEW", portName: newPort, title: r.title, videoUrl: r.video }),
        }),
      );
      await refresh();
    });
  }
  const save = () =>
    session &&
    attempt(async () => {
      try {
        await put(session, false);
        setNotice("Saved.");
      } catch (e: any) {
        if (e.status !== 409 || !e.body?.current) throw e;
        version.current = e.body.current.version;
        throw Error("Someone else saved this while you were drawing. Press Save again to replace their version with yours, or open it again to see theirs.");
      }
      await refresh();
    });
  const saveCopy = () =>
    session &&
    attempt(async () => {
      adopt(await api("/sessions", { method: "POST", body: JSON.stringify({ kind: "PREP", ...content(session), save: true }) }));
      setNotice("Saved as your own copy.");
      await refresh();
    });
  const remove = (s: { id: string; title: string }) => {
    if (!confirm(`Delete "${s.title}"? This can't be undone.`)) return;
    return attempt(async () => {
      await api(`/sessions/${s.id}`, { method: "DELETE" });
      if (session?.id === s.id) {
        openId.current = null;
        setSession(null);
        setChanged(false);
        window.history.replaceState(null, "", window.location.pathname);
      }
      await refresh();
    });
  };

  useEffect(() => {
    const id = params.get("session"),
      clip = params.get("clip"),
      want = params.get("port")?.toLowerCase();
    if (id && id !== openId.current) void open(id);
    else if (clip) void openClip(clip);
    const match = want && ports.find((p) => p.name.toLowerCase() === want);
    if (match) setNewPort(match.name);
  }, [params]);

  // A temporary prep keeps itself up to date, so a reload doesn't lose it before you decide to save it.
  useEffect(() => {
    if (!session || !temporary || !mine || !changed) return;
    const t = setTimeout(
      () =>
        put(session, true).catch((e: any) => {
          if (e.status === 404) setNotice(e.message);
        }),
      1500,
    );
    return () => clearTimeout(t);
  }, [board, session, temporary, mine, changed]);

  const lists = useMemo(() => {
    const of = sessions.filter((s) => s.kind === kind);
    if (!prep) return [{ title: "Reviews", items: of, empty: "No reviews yet." }];
    const kept = of.filter((s) => s.mine && s.saved),
      rest = of.filter((s) => s.mine && !s.saved),
      others = of.filter((s) => !s.mine);
    return [
      { title: `Saved preps · ${kept.length} of ${limit}`, items: kept, empty: "Press Save on a prep to keep it here." },
      ...(rest.length ? [{ title: "Not saved", items: rest, empty: "" }] : []),
      ...(others.length ? [{ title: "From other members", items: others, empty: "" }] : []),
    ];
  }, [sessions, kind, prep, limit]);

  const lead = session && (
    <>
      <input className="prTitle" aria-label="Name" value={session.title} maxLength={160} onChange={(e) => patch({ title: e.target.value })} />
      <select aria-label="Port" value={session.port_name} onChange={(e) => patch({ port_name: e.target.value })}>
        {ports.map((p) => (
          <option key={p.name}>{p.name}</option>
        ))}
      </select>
    </>
  );
  const copyOnly = temporary && !mine;
  const actions = session && (
    <button type="button" className="goldButton" disabled={busy || (!temporary && !changed)} onClick={() => void (copyOnly ? saveCopy() : save())}>
      {copyOnly ? "Save a copy" : temporary ? "Save" : changed ? "Save changes" : "Saved"}
    </button>
  );

  return (
    <div ref={workspace.ref} className={`prepReviewExperience prWorkspaceRoot ${workspace.fullscreen ? "prWorkspaceFullscreen" : ""}`}>
      {!session && (
        <header className="prHero">
          <div>
            <h1>{prep ? "Battle Prep" : "VOD Review"}</h1>
            <p>{prep ? "Draw up the plan on the port's own map." : "Draw on the video and work out what happened on the map."}</p>
          </div>
        </header>
      )}
      {notice && (
        <div className="notice" role="status" onClick={() => setNotice("")}>
          {notice}
        </div>
      )}
      <div className={session ? "prLayout" : "prLayout list"}>
        {!session && (
          <aside className="prSidebar panel">
            <form
              className="prCreate"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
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
              <label>
                Name
                <input value={newTitle} maxLength={160} onChange={(e) => setNewTitle(e.target.value)} placeholder="Optional" />
              </label>
              {!prep && (
                <label>
                  Video link
                  <input value={newVideo} onChange={(e) => setNewVideo(e.target.value)} placeholder="Misfit Replay, YouTube or .mp4" />
                </label>
              )}
              <button className="goldButton" disabled={busy}>
                New {prep ? "prep" : "review"}
              </button>
            </form>
          </aside>
        )}
        <main className="prMain">
          {!session ? (
            <div className="panel prSidebar">
            {lists.map((l) => (
              <section key={l.title} className="prSessions">
                <h4>{l.title}</h4>
                {l.items.length ? (
                  <ul>
                    {l.items.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => void open(s.id)}>
                          <b>{s.title}</b>
                          <small>
                            {s.port_name} · {s.mine || !s.owner_name ? day(s.updated_at) : s.owner_name}
                          </small>
                        </button>
                        {s.mine && (
                          <button type="button" className="prDelete" aria-label={`Delete ${s.title}`} title="Delete" onClick={() => void remove(s)}>
                            ×
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{l.empty}</p>
                )}
              </section>
            ))}
            {prep && <p className="prNote">A prep you don't save is deleted a day after you last use it. Saved preps stay until nobody has opened them for 3 months.</p>}
            </div>
          ) : (
            <>
              {!workspace.fullscreen && (
                <section className="panel prSessionHead">
                  <button type="button" className="outlineButton" onClick={close}>
                    All {prep ? "preps" : "reviews"}
                  </button>
                  <div className="prSessionName">{lead}</div>
                  <p className="prFacts">
                    {port && `${port.rate} · ${port.size}v${port.size}`}
                    {temporary && <span className="prTemp">{copyOnly ? "Someone else's temporary prep" : "Temporary"}</span>}
                  </p>
                  <div className="prSessionActions">
                    {actions}
                    <button type="button" className="dangerGhost" disabled={busy} onClick={() => void remove(session)}>
                      Delete
                    </button>
                  </div>
                </section>
              )}
              <section className="panel prToolPanel">
                {!prep && !workspace.fullscreen && (
                  <label className="prReviewUrl">
                    Video link
                    <input value={session.video_url ?? ""} onChange={(e) => patch({ video_url: e.target.value })} placeholder="Misfit Replay, YouTube or .mp4 link" />
                  </label>
                )}
                <Studio
                  planId={session.id}
                  board={board}
                  onBoard={(b) => {
                    setBoard(b);
                    touch();
                  }}
                  mapUrl={port?.mapUrl ?? null}
                  port={session.port_name}
                  video={
                    prep
                      ? undefined
                      : {
                          url: session.video_url ?? "",
                          below: (
                            <ReviewBookmarks value={session.view_state.bookmarks} onChange={(bookmarks) => patch({ view_state: { ...session.view_state, bookmarks } })} />
                          ),
                        }
                  }
                  fullscreen={workspace.fullscreen}
                  onFullscreen={() => void workspace.toggle()}
                  lead={lead}
                  actions={actions}
                />
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
