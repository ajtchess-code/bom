"use client";
// Tabs for the Clash of Clans record (war wins, league, roster, capital). Panels are rendered on the server and
// passed in; this only switches which one is visible, with arrow-key support.
import { useId, useRef, useState, type ReactNode } from "react";

export type ClashTab = { id: string; label: string; content: ReactNode };

export default function ClashTabs({ tabs, styles }: { tabs: ClashTab[]; styles: Record<string, string> }) {
  const [active, setActive] = useState(tabs[0]?.id);
  const base = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: React.KeyboardEvent, i: number) {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (next == null) return;
    e.preventDefault();
    const j = (next + tabs.length) % tabs.length;
    setActive(tabs[j].id);
    buttons.current[j]?.focus();
  }
  return (
    <div className={styles.tabs}>
      <div role="tablist" aria-label="Clan record" className={styles.tabList}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            role="tab"
            id={`${base}-${t.id}-tab`}
            aria-selected={active === t.id}
            aria-controls={`${base}-${t.id}`}
            tabIndex={active === t.id ? 0 : -1}
            className={styles.tab}
            onClick={() => setActive(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`${base}-${t.id}`} aria-labelledby={`${base}-${t.id}-tab`} hidden={active !== t.id} className={styles.panel}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
