"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { emojiUrl, type Picked, type Server } from "./shared";
import s from "./customize.module.css";

const KEY = "bom.emoji.recent";
type Group = { key: string; title: string; mark: string; image?: string | null; items: Picked[] };
const titles: Record<string, [string, string]> = {
  smileys_emotion: ["Smileys", "🙂"], people_body: ["People", "🙋"], animals_nature: ["Nature", "🍃"], food_drink: ["Food", "🍜"], activities: ["Activities", "🎮"],
  travel_places: ["Travel", "🚲"], objects: ["Objects", "💡"], symbols: ["Symbols", "❤️"], flags: ["Flags", "🏴‍☠️"],
};
let standard: Promise<[string, [string, string][]][]> | undefined;
const readRecent = (): Picked[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]").slice(0, 18); } catch { return []; } };
const same = (a: Picked, b: Picked) => ("id" in a ? "id" in b && a.id === b.id : "char" in b && a.char === b.char);
export const EmojiView = ({ emoji, size = 32 }: { emoji: Picked; size?: number }) =>
  "id" in emoji ? <img src={emojiUrl(emoji)} alt="" width={size} height={size} loading="lazy" /> : <span className={s.char} style={{ fontSize: size * 0.82 }}>{emoji.char}</span>;

/** Emojis from the servers a member shares with the bot, and the standard ones. */
export default function EmojiPicker({ servers, onPick }: { servers: Server[]; onPick: (e: Picked) => void }) {
  const [all, setAll] = useState<[string, [string, string][]][]>([]);
  const [recent, setRecent] = useState<Picked[]>([]);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<{ emoji: Picked; from: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setRecent(readRecent());
    void (standard ??= fetch("/emoji.json").then((r) => r.json())).then(setAll).catch(() => { standard = undefined; });
  }, []);
  const groups = useMemo<Group[]>(() => {
    const own = servers.map((g) => ({ key: "server-" + g.id, title: g.name, mark: g.name.slice(0, 1), image: g.icon, items: g.emojis as Picked[] }));
    const usable = recent.filter((r) => !("id" in r) || own.some((g) => g.items.some((i) => same(i, r))));
    return [
      ...(usable.length ? [{ key: "recent", title: "Recently used", mark: "🕘", items: usable }] : []),
      ...own,
      ...Object.keys(titles).flatMap((k) => { const found = all.find((g) => g[0] === k); return found ? [{ key: k, title: titles[k][0], mark: titles[k][1], items: found[1].map(([char, name]) => ({ char, name })) }] : []; }),
    ];
  }, [all, recent, servers]);
  const words = search.trim().toLowerCase().replace(/^:|:$/g, "");
  const results = words ? groups.filter((g) => g.key !== "recent").flatMap((g) => g.items.filter((i) => i.name.toLowerCase().replace(/_/g, " ").includes(words.replace(/_/g, " ")))).slice(0, 180) : null;
  function pick(e: Picked) {
    const next = [e, ...recent.filter((r) => !same(r, e))].slice(0, 18);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    onPick(e);
  }
  const grid = (items: Picked[], from: string) => (
    <div className={s.emojiGrid}>
      {items.map((e) => (
        <button type="button" key={"id" in e ? e.id : e.char} aria-label={e.name} title={"id" in e ? `:${e.name}:` : e.name} onClick={() => pick(e)} onMouseEnter={() => setShown({ emoji: e, from })} onFocus={() => setShown({ emoji: e, from })}>
          <EmojiView emoji={e} />
        </button>
      ))}
    </div>
  );
  return (
    <div className={s.picker}>
      <div className={s.search}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M16 16l5 5M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" /></svg>
        <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find the perfect emoji" aria-label="Find an emoji" />
      </div>
      <div className={s.pickerBody}>
        <nav aria-label="Emoji groups">
          {groups.map((g) => (
            <button type="button" key={g.key} title={g.title} aria-label={g.title} onClick={() => { setSearch(""); requestAnimationFrame(() => list.current?.querySelector(`[data-group="${g.key}"]`)?.scrollIntoView({ block: "start" })); }}>
              {g.image ? <img src={g.image} alt="" width="26" height="26" /> : <span className={s.char}>{g.mark}</span>}
            </button>
          ))}
        </nav>
        <div className={s.emojiList} ref={list}>
          {results ? (results.length ? grid(results, "") : <p>No emoji has this name.</p>) : groups.map((g) => (
            <section key={g.key} data-group={g.key} className={s.emojiGroup}><h4>{g.title}</h4>{grid(g.items, "id" in (g.items[0] ?? {}) ? g.title : "")}</section>
          ))}
        </div>
      </div>
      <footer>{shown ? <><EmojiView emoji={shown.emoji} /><span><b>{"id" in shown.emoji ? `:${shown.emoji.name}:` : shown.emoji.name}</b>{shown.from && <small>from {shown.from}</small>}</span></> : <span><small>Choose an emoji</small></span>}</footer>
    </div>
  );
}
