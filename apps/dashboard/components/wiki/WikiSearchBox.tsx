"use client";
// Wiki search as you type, using the same typo-tolerant search as BOM Banter. Enter opens the best match.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./WikiNative.module.css";

type Hit = { title: string; section: string; href: string; path: string };

export default function WikiSearchBox({ autoFocus = false, compact = false }: { autoFocus?: boolean; compact?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/internal/wiki/copy/search?q=${encodeURIComponent(term)}&limit=8`, { cache: "no-store" });
        const d = await r.json();
        if (n === seq.current) {
          setHits(d.hits ?? []);
          setActive(0);
          setOpen(true);
        }
      } catch {
        /* keep the last results */
      }
    }, 140);
    return () => clearTimeout(t);
  }, [q]);
  const go = (h?: Hit) => {
    if (!h) return;
    setOpen(false);
    router.push(h.href);
  };
  return (
    <div className={`${styles.search} ${compact ? styles.searchCompact : ""}`}>
      <input
        type="search"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls="wiki-search-results"
        aria-label="Search the wiki"
        placeholder={compact ? "Search the wiki" : "Try “ansn armour”, “fastest rank 3 ship”, “nevis”…"}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => hits.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, hits.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            go(hits[active]);
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && q.trim().length >= 2 && (
        <ul id="wiki-search-results" role="listbox" className={styles.results}>
          {hits.length ? (
            hits.map((h, i) => (
              <li key={h.path} role="option" aria-selected={i === active} onMouseDown={() => go(h)} onMouseEnter={() => setActive(i)}>
                <span>{h.title}</span>
                <small>{h.section}</small>
              </li>
            ))
          ) : (
            <li className={styles.none}>Nothing matches “{q.trim()}”.</li>
          )}
        </ul>
      )}
    </div>
  );
}
