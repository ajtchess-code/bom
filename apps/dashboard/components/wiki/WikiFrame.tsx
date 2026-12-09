"use client";
// The WoSB Wiki inside the member dashboard. It is the same copy the public site serves, so every page and tool
// works here; this keeps the address bar in step so a wiki page can be bookmarked or shared.
import { useEffect, useRef, useState } from "react";

export default function WikiFrame({ page }: { page: string | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [path, setPath] = useState(page ?? "");
  const [src, setSrc] = useState(`/compendium/${page ?? "index.html"}`);
  useEffect(() => {
    // A new dashboard link to another wiki page while the wiki is already open.
    setSrc(`/compendium/${page ?? "index.html"}`);
  }, [page]);
  const onLoad = () => {
    try {
      const w = frame.current?.contentWindow;
      if (!w) return;
      const here = (w.location.pathname.replace(/^\/compendium\/?/, "") + w.location.search + w.location.hash).replace(/^index\.html$/, "");
      setPath(here);
      const url = here ? `/dashboard/wiki?page=${encodeURIComponent(here)}` : "/dashboard/wiki";
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* The frame left the wiki for another site: leave the address alone. */
    }
  };
  return (
    <div className="wikiFrame">
      <iframe ref={frame} src={src} title="WoSB Wiki" onLoad={onLoad} allow="fullscreen; clipboard-write" />
      <a className="wikiFrameOpen" href={`/compendium/${path || "index.html"}`} target="_blank" rel="noreferrer">
        Open in a new tab
      </a>
    </div>
  );
}
