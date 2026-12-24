// Draws Components V2 messages roughly the way Discord does: texts, lines, sections, buttons, pictures and fold-outs.
import { Fragment, type ReactNode } from "react";
import s from "./DiscordMessages.module.css";

/** Bold, italics, code, links, headings, small print and lists: what the bot's own messages use. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((p, i) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
    if (link) return <span key={i} className={s.link}>{link[1]}</span>;
    if (/^\*\*.+\*\*$/s.test(p)) return <strong key={i}>{inline(p.slice(2, -2))}</strong>;
    if (/^__.+__$/s.test(p)) return <u key={i}>{p.slice(2, -2)}</u>;
    if (/^\*.+\*$/s.test(p)) return <em key={i}>{p.slice(1, -1)}</em>;
    if (/^`.+`$/s.test(p)) return <code key={i}>{p.slice(1, -1)}</code>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}
export const Markdown = ({ text }: { text: string }) => (
  <div className={s.text}>
    {text.split("\n").map((line, i) => {
      const h = /^(#{1,3}) (.*)$/.exec(line);
      if (h) return <p key={i} className={s["h" + h[1]!.length]}>{inline(h[2]!)}</p>;
      if (line.startsWith("-# ")) return <p key={i} className={s.small}>{inline(line.slice(3))}</p>;
      if (/^[-*] /.test(line)) return <p key={i} className={s.item}>{inline(line.slice(2))}</p>;
      return <p key={i}>{line ? inline(line) : "\u00a0"}</p>;
    })}
  </div>
);
function Part({ c }: { c: any }): ReactNode {
  if (c.type === 10) return <Markdown text={c.content} />;
  if (c.type === 14) return c.divider === false ? <i className={s.gap} /> : <hr className={s.line} />;
  if (c.type === 1) return <div className={s.row}>{c.components.map((x: any, i: number) => <Part key={i} c={x} />)}</div>;
  if (c.type === 2) return <span className={s.button}>{c.emoji?.name && !c.emoji.id ? c.emoji.name + " " : ""}{c.label}{c.style === 5 ? " ↗" : ""}</span>;
  if (c.type === 9) return <div className={s.section}><div>{c.components.map((x: any, i: number) => <Part key={i} c={x} />)}</div><Part c={c.accessory} /></div>;
  if (c.type === 11) return <img className={s.thumb} src={c.media.url.startsWith("attachment://") ? "/branding/defaults/crest-small.webp" : c.media.url} alt="" />;
  if (c.type === 24) return (
    <div className={s.folds}>
      {c.items.map((x: any, i: number) => (
        <details key={i} open={x.expanded || undefined}>
          <summary><b>{x.label}</b>{x.description && <span>{x.description}</span>}</summary>
          <div>{x.components.map((y: any, n: number) => <Part key={n} c={y} />)}</div>
        </details>
      ))}
    </div>
  );
  if (c.type === 17) return <div className={s.box} style={{ borderLeftColor: `#${Number(c.accent_color ?? 0).toString(16).padStart(6, "0")}` }}>{c.components.map((x: any, i: number) => <Part key={i} c={x} />)}</div>;
  return null;
}
export default function DiscordMessages({ messages }: { messages: any[][] }) {
  return (
    <div className={s.chat}>
      {messages.map((m, i) => (
        <div className={s.message} key={i}>
          <img src="/branding/defaults/misfit.webp" alt="" width={40} height={40} />
          <div><p className={s.author}>Misfit <i>APP</i></p>{m.map((c, n) => <Part key={n} c={c} />)}</div>
        </div>
      ))}
    </div>
  );
}
