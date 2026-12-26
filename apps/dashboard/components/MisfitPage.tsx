"use client";
import { isLang, languages, misfitText, type Lang } from "@/lib/misfitText";
import { useEffect, useRef, useState } from "react";
import styles from "@/app/dashboard/misfit/misfit.module.css";

type Pref = { lang: string; spoken?: string; roles: string[]; speak: boolean };
type Health = { canSpeak: boolean; testing: boolean; connected: boolean; channel: string | null; desktop: boolean; active: boolean; reason: string };

async function post(action: string, body: object = {}) {
  const res = await fetch("/api/misfit/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, body: await res.json() };
}

export default function MisfitPage({ release }: { release: { file: string; version: string; sha256: string } }) {
  const [pref, setPref] = useState<Pref | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  const [health, setHealth] = useState<Health | null>(null);
  const [notice, setNotice] = useState("");
  const [diagnostic, setDiagnostic] = useState("");
  const [handoff, setHandoff] = useState("");
  const [code, setCode] = useState("");
  const started = useRef(false);
  const t = misfitText(lang);

  function accept(next: Pref) {
    setPref(next);
    // The page follows the language chosen in the app, then the browser's.
    const browser = navigator.language.slice(0, 2);
    const chosen = next.spoken && next.spoken !== "auto" ? next.spoken : next.lang !== "en" ? next.lang : browser;
    if (isLang(chosen)) setLang(chosen);
  }
  async function change(body: object) {
    setNotice(t.saving);
    try {
      const result = await post("save", body);
      if (!result.ok) throw Error(result.body.error);
      accept(result.body.pref);
      setNotice(t.saved);
      if ("code" in body) {
        setCode("");
        history.replaceState(null, "", "/dashboard/misfit");
      }
    } catch (e) {
      setNotice((e instanceof Error && e.message) || t.failed);
    }
  }
  async function disconnect() {
    const result = await post("disconnect").catch(() => null);
    setNotice(result?.ok ? t.disconnected : t.failed);
  }
  async function diagnose(action: "test" | "provider") {
    const start = !health?.testing;
    try {
      const result = await post(action, { start });
      if (action === "test" && result.ok) setHealth((old) => (old ? { ...old, testing: start } : old));
      setDiagnostic(result.body.error || result.body.message || "");
    } catch {
      setDiagnostic(t.failed);
    }
  }

  useEffect(() => {
    let stopped = false;
    async function poll() {
      if (document.hidden || stopped) return;
      const result = await post("status").catch(() => null);
      if (!stopped) setHealth(result?.ok ? result.body : null);
    }
    void poll();
    const timer = setInterval(poll, health?.testing ? 1000 : 6000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [health?.testing]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    const request = params.get("connect");
    setCode(params.get("code") || "");
    async function load() {
      const result = await post("load");
      if (!result.ok) throw Error(result.body.error);
      accept(result.body.pref);
      return result.body.pref as Pref;
    }
    // The desktop app opened this page to sign in. Hand it a single-use grant.
    async function connect() {
      const result = await post("connect", { code: request });
      if (!result.ok || !/^[a-f0-9]{64}$/.test(result.body.grant)) throw Error(result.body.error);
      const target = "org.bandofmisfits.misfit://link/" + result.body.grant;
      setHandoff(target);
      location.href = target;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const check = await post("load", { request });
        if (check.ok && check.body.pairedRequest) {
          history.replaceState(null, "", "/dashboard/misfit");
          setHandoff("");
          return;
        }
      }
      setNotice(misfitText("en").reopen);
    }
    void load()
      .then(() => (request ? connect() : undefined))
      .catch((e) => setNotice(e?.message || misfitText("en").failed));
  }, []);

  const state = !health ? null : health.desktop ? "online" : health.connected ? "paused" : "none";
  return (
    <div className={styles.page} lang={lang}>
      <header className={styles.top}>
        <h1>{t.title}</h1>
        <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          {Object.entries(languages).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </header>

      <section className={styles.hero}>
        <img src="/misfit/crest.webp" alt="" width="104" height="104" />
        <div>
          <p className={styles.lead}>{t.lead}</p>
          <a className="goldButton" href="/api/misfit/download" download={release.file}>
            {t.download}
          </a>
          <a className="outlineButton" href="/misfit">
            Misfit ·{" "}
            {
              {
                en: "Push notifications",
                es: "Notificaciones push",
                ko: "푸시 알림",
                zh: "推送通知",
                fr: "Notifications push",
                de: "Push-Mitteilungen",
                ru: "Уведомления",
              }[lang]
            }
          </a>
          <small>
            {t.size} · {release.version}
          </small>
        </div>
      </section>

      {handoff && (
        <p className={styles.call} role="status">
          {t.allow} <a href={handoff}>{t.open}</a>
        </p>
      )}
      {code && (
        <div className={styles.call}>
          <span>
            {t.approveHint} <b>{code}</b>
          </span>
          <button className="goldButton" onClick={() => void change({ code })}>
            {t.approve}
          </button>
        </div>
      )}

      {state === "none" || !health ? (
        <ol className={styles.steps}>
          <li>{t.step1}</li>
          <li>{t.step2}</li>
          <li>{t.step3}</li>
        </ol>
      ) : (
        <section className={styles.card}>
          <span className={styles.dot} data-state={state === "online" ? (health.active ? "good" : "wait") : "off"} />
          <div>
            <b>{t[state!]}</b>
            <small>{!health.channel ? t.noChannel : health.reason}</small>
          </div>
        </section>
      )}
      <p className={styles.fine}>{t.unsigned} <a href="https://github.com/ajtchess-code/bom#code-signing-policy">{t.signing}</a></p>

      <section className={styles.settings}>
        <h2>{t.settings}</h2>
        <label>
          {t.speak}
          <select
            disabled={!pref}
            value={pref?.spoken || (pref?.lang === "en" ? "en" : "auto")}
            onChange={(e) => void change({ spoken: e.target.value })}
          >
            {Object.entries(languages).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="auto">{t.auto}</option>
          </select>
        </label>
        <label>
          {t.into}
          <select disabled={!pref} value={pref?.lang ?? "en"} onChange={(e) => void change({ lang: e.target.value })}>
            {Object.entries(languages).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            disabled={!pref}
            checked={pref?.speak === false}
            onChange={(e) => void change({ speak: !e.target.checked, voiceChanged: true })}
          />
          <span>
            {t.exclude}
            <small>{t.excludeHint}</small>
          </span>
        </label>
        <p role="status" className={styles.status}>
          {notice}
        </p>
      </section>

      <details className={styles.help}>
        <summary>{t.help}</summary>
        <p>{t.helpRole}</p>
        <div className={styles.row}>
          <button className="outlineButton" onClick={() => void diagnose("provider")}>
            {t.engine}
          </button>
          <button
            className="outlineButton"
            disabled={!health?.desktop || !health?.channel || !health?.canSpeak}
            onClick={() => void diagnose("test")}
          >
            {health?.testing ? t.stop : t.test}
          </button>
          <button className="outlineButton" disabled={!health?.connected} onClick={() => void disconnect()}>
            {t.disconnect}
          </button>
        </div>
        <p role="status">{diagnostic}</p>
        <p>{t.privacy}</p>
        <p className={styles.sum}>
          {t.verify} (SHA-256): <code>{release.sha256}</code>
        </p>
      </details>
    </div>
  );
}
