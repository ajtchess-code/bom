// Finds services that still run but no longer do anything. Each one sends a sign of life every 10 seconds
// (scripts/runtime-diagnostics.cjs), which stops when its event loop is stuck.
export const SILENT_MS = 120_000, OFFLINE_MS = 10 * 60_000;
export class Liveness {
  #services = new Map();
  #checkedAt = null;
  started(name, now = Date.now()) { this.#services.set(name, { at: now, spoke: false, offlineSince: null }); }
  ended(name) { this.#services.delete(name); }
  message(name, m, now = Date.now()) {
    const s = this.#services.get(name);
    if (!s || m?.bom !== "alive") return;
    s.at = now; s.spoke = true;
    // Only the Discord bot reports whether it is connected.
    if (m.discord === true) s.offlineSince = null;
    else if (m.discord === false) s.offlineSince ??= now;
  }
  /** Services to restart: [{name, why}]. Call it regularly. */
  check(now = Date.now()) {
    const gap = this.#checkedAt === null ? 0 : now - this.#checkedAt;
    this.#checkedAt = now;
    // The whole machine was paused or overloaded, so silence says nothing about one service.
    if (gap > 60_000) { for (const s of this.#services.values()) { s.at = now; if (s.offlineSince !== null) s.offlineSince = now; } return []; }
    const stuck = [];
    for (const [name, s] of this.#services) {
      if (s.spoke && now - s.at > SILENT_MS) stuck.push({ name, why: "silent" });
      else if (s.offlineSince !== null && now - s.offlineSince > OFFLINE_MS) stuck.push({ name, why: "offline" });
    }
    return stuck;
  }
}
