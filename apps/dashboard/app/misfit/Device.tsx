"use client";
import { useEffect, useState } from "react";
import { isLang, type Lang } from "@/lib/misfitText";
import styles from "./misfit.module.css";

const labels = {
  en: [
    "Port battle invitations",
    "Log in with Discord",
    "Push notifications",
    "On",
    "Off",
    "On iPhone or iPad, tap Share → Add to Home Screen, then open Misfit from there.",
  ],
  es: [
    "Invitaciones a batallas portuarias",
    "Iniciar sesión con Discord",
    "Notificaciones push",
    "Sí",
    "No",
    "En iPhone o iPad, toca Compartir → Añadir a pantalla de inicio y abre Misfit desde allí.",
  ],
  fr: [
    "Invitations aux batailles de port",
    "Connexion avec Discord",
    "Notifications push",
    "Oui",
    "Non",
    "Sur iPhone ou iPad, touchez Partager → Sur l’écran d’accueil, puis ouvrez Misfit depuis cet écran.",
  ],
  de: [
    "Einladungen zu Hafenschlachten",
    "Mit Discord anmelden",
    "Push-Mitteilungen",
    "An",
    "Aus",
    "Auf iPhone oder iPad über Teilen → Zum Home-Bildschirm hinzufügen und Misfit von dort öffnen.",
  ],
  ko: [
    "항구전 초대",
    "Discord로 로그인",
    "푸시 알림",
    "켜짐",
    "꺼짐",
    "iPhone 또는 iPad에서 공유 → 홈 화면에 추가를 누른 후 홈 화면에서 Misfit을 여세요.",
  ],
  zh: [
    "港口战邀请",
    "使用 Discord 登录",
    "推送通知",
    "开",
    "关",
    "在 iPhone 或 iPad 上，轻点“分享”→“添加到主屏幕”，然后从主屏幕打开 Misfit。",
  ],
  ru: [
    "Приглашения на бои за порт",
    "Войти через Discord",
    "Уведомления",
    "Вкл.",
    "Выкл.",
    "На iPhone или iPad нажмите «Поделиться» → «На экран Домой», затем откройте Misfit с этого экрана.",
  ],
};
async function api(method = "GET", body?: object) {
  const response = await fetch("/api/internal/misfit/push", {
    method,
    cache: "no-store",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Unavailable");
  return response.json();
}
async function fingerprint(endpoint: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
export default function Device({ name }: { name: string | null }) {
  const [language, setLanguage] = useState<Lang>("en"),
    [ios, setIos] = useState(false);
  const [ready, setReady] = useState<{ manager: PushManager; key: string } | null>(null);
  const [on, setOn] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const t = labels[language];
  useEffect(() => {
    const lang = navigator.language.split("-")[0];
    if (isLang(lang)) setLanguage(lang);
    if (
      (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) &&
      !matchMedia("(display-mode: standalone)").matches &&
      !(navigator as any).standalone
    ) {
      setIos(true);
      return;
    }
    if (!name) return;
    if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
      setError("This browser doesn’t support push. Open Misfit in Safari, Chrome, Edge or Firefox.");
      return;
    }
    async function init() {
      await navigator.serviceWorker.register("/misfit-sw.js", { scope: "/misfit" });
      const { pushManager: manager } = await navigator.serviceWorker.ready;
      const [sub, config] = await Promise.all([manager.getSubscription(), api()]);
      const active = sub && config.devices.includes(await fingerprint(sub.endpoint));
      setOn(Boolean(active));
      if (sub && !active)
        setError("This browser has an unlinked subscription. Turning on push will replace it.");
      setReady({ manager, key: config.publicKey });
    }
    init().catch(() => setError("Couldn’t check your subscription. Refresh to try again."));
  }, [name]);
  async function toggle() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!on && (await Notification.requestPermission()) !== "granted") {
        setError("Allow notifications for Misfit in your device or browser settings.");
        return;
      }
      const old = await ready.manager.getSubscription();
      if (old) {
        if (on) await api("DELETE", { endpoint: old.endpoint });
        await old.unsubscribe();
      }
      if (!on) {
        const sub = await ready.manager.subscribe({ userVisibleOnly: true, applicationServerKey: ready.key });
        try {
          await api("POST", {
            subscription: sub.toJSON(),
            locale: navigator.language,
            zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          });
        } catch (e) {
          await sub.unsubscribe();
          throw e;
        }
      }
      setOn(!on);
    } catch {
      setError("Couldn’t update notifications. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div lang={language}>
      <p>
        {t[0]}
        {name && (
          <>
            <br />
            {name}
          </>
        )}
      </p>
      {ios ? (
        <small>{t[5]}</small>
      ) : !name ? (
        <a className={styles.login} href="/api/auth/discord/start?return=misfit">
          {t[1]}
        </a>
      ) : (
        <button
          type="button"
          className={styles.toggle}
          role="switch"
          aria-checked={on}
          aria-label={t[2]}
          disabled={!ready || busy}
          onClick={toggle}
        >
          {t[2]}
          <span>{!ready || busy ? "…" : on ? t[3] : t[4]}</span>
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
