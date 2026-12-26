// Sends the bot's own problems to the channels chosen in Admin → Diagnostics.
import { alertMessage } from "../packages/shared/dist/alerts.js";

const REPEAT_MS = 15 * 60_000;
/** `loadChannels` returns [{kind, channel_id}]. The last answer is kept, because the database may be the thing that is down. */
export function createAlerts({ token, loadChannels, send = fetch, now = Date.now, warn = console.warn }) {
  let channels = new Map(), loadedAt = -Infinity;
  const last = new Map();
  async function refresh() {
    if (now() - loadedAt < 60_000) return;
    try { channels = new Map((await loadChannels()).map((r) => [r.kind, r.channel_id])); loadedAt = now(); }
    catch (error) { warn(`[alerts] channels could not be read (${error?.message ?? error})`); }
  }
  /** The same problem (`key`) is reported once in 15 minutes. The next message says how often it happened meanwhile. */
  async function alert(kind, key, { title, text, tone }) {
    const before = last.get(key);
    if (before && now() - before.at < REPEAT_MS) { before.more++; return false; }
    const entry = { at: now(), more: 0 };
    last.set(key, entry);
    await refresh();
    const channel = channels.get(kind);
    if (!channel || !token) return false;
    const more = before?.more ? `\nThis also happened ${before.more} more ${before.more === 1 ? "time" : "times"} since the last message.` : "";
    try {
      const r = await send(`https://discord.com/api/v10/channels/${channel}/messages`, {
        method: "POST", headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify(alertMessage({ title, text: text + more, tone }, now())), signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`Discord answered ${r.status}`);
      return true;
    } catch (error) {
      last.delete(key);
      warn(`[alerts] not sent (${error?.message ?? error}): ${title}`);
      return false;
    }
  }
  return { alert, refresh };
}
