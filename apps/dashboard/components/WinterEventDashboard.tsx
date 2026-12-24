"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  WINTER_SHOP_ITEMS,
  calculateWinterCart,
  computeWinterBestValueGroups,
  estimateWinterFarming,
  type WinterShopCategory,
} from "@bom/shared";
import styles from "./WinterEventDashboard.module.css";

type Tab = "calculator" | "value" | "donations";
type DonorSort = "total" | "heavy" | "saxon";
type AmmoType = "HEAVY_SHOT" | "SAXON_SHOT";

const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString("en-US");
const STORAGE_CART = "bom.winter.cart.v1";
const STORAGE_OWNED = "bom.winter.owned.v1";
const CATEGORIES: Array<"All" | WinterShopCategory> = ["All", "Ammo & Currencies", "Valuables", "Designs"];
const DONATE_PRESETS = [6000, 8000, 12000, 16000, 40000, 80000];

const CONSUMABLE_REF = [
  { name: "Saxon Shots x8,000", price: 80, yieldAmount: 8000, unit: "shots", perGoat: "100 shots" },
  { name: "Heavy Shots x6,000", price: 150, yieldAmount: 6000, unit: "shots", perGoat: "40 shots" },
  { name: "Volcanic Ore x3,000", price: 225, yieldAmount: 3000, unit: "ore", perGoat: "13.33 ore" },
  { name: "75,000 Gold", price: 55, yieldAmount: 75000, unit: "gold", perGoat: "1,363.6 gold" },
  { name: "125 Pearls", price: 740, yieldAmount: 125, unit: "pearls", perGoat: "0.17 pearls" },
];

async function winterApi(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const r = await fetch(`/api/internal/winter-event${path}`, { ...init, headers, cache: "no-store" });
  const text = await r.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text };
  }
  if (!r.ok) throw new Error(body?.message ?? body?.error ?? `Request failed (${r.status})`);
  return body;
}

export default function WinterEventDashboard({ initial }: { initial: any }) {
  const [tab, setTab] = useState<Tab>("calculator");
  const [data, setData] = useState<any>(initial);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Calculator state (persisted locally per browser)
  const [cart, setCart] = useState<Record<string, number>>({});
  const [ownedGoats, setOwnedGoats] = useState<number>(0);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"All" | WinterShopCategory>("All");

  // Donation form state
  const [ammoType, setAmmoType] = useState<AmmoType>("SAXON_SHOT");
  const [portName, setPortName] = useState<string>(initial?.bomPorts?.[0] ?? initial?.allPorts?.[0] ?? "");
  const [amount, setAmount] = useState<string>("8000");
  const [note, setNote] = useState<string>("");
  const [donorSort, setDonorSort] = useState<DonorSort>("total");

  useEffect(() => {
    try {
      const savedCart = localStorage.getItem(STORAGE_CART);
      if (savedCart) {
        const parsed = JSON.parse(savedCart);
        if (parsed && typeof parsed === "object") setCart(parsed);
      }
      const savedOwned = localStorage.getItem(STORAGE_OWNED);
      if (savedOwned) setOwnedGoats(Math.max(0, Number(savedOwned) || 0));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CART, JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_OWNED, String(ownedGoats));
    } catch {
      // ignore storage errors
    }
  }, [ownedGoats]);

  const refresh = useCallback(async () => {
    const fresh = await winterApi("/overview");
    setData(fresh);
    if (!portName) {
      setPortName(fresh?.bomPorts?.[0] ?? fresh?.allPorts?.[0] ?? "");
    }
  }, [portName]);

  useEffect(() => {
    if (!initial) void refresh().catch(() => {});
  }, [initial, refresh]);

  const valueGroups = useMemo(() => computeWinterBestValueGroups(), []);
  const bestItemIds = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of valueGroups) {
      map.set(g.bestTier.item.id, g.bestTier.bonusVsSmallestPct);
    }
    return map;
  }, [valueGroups]);

  const summary = useMemo(() => calculateWinterCart(cart, ownedGoats), [cart, ownedGoats]);
  const farming = useMemo(() => estimateWinterFarming(summary.remainingSeaGoats), [summary.remainingSeaGoats]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return WINTER_SHOP_ITEMS.filter(
      (item) =>
        (category === "All" || item.category === category) &&
        (!q || item.name.toLowerCase().includes(q) || item.yieldUnit.toLowerCase().includes(q)),
    );
  }, [search, category]);

  function setQty(itemId: string, qty: number, repeatable: boolean) {
    const clamped = Math.max(0, repeatable ? Math.min(999, Math.floor(qty)) : qty > 0 ? 1 : 0);
    setCart((prev) => {
      if (!clamped) {
        const next = { ...prev };
        delete next[itemId];
        return next;
      }
      return { ...prev, [itemId]: clamped };
    });
  }

  function addQty(itemId: string, delta: number, repeatable: boolean) {
    setQty(itemId, (cart[itemId] ?? 0) + delta, repeatable);
  }

  const bomPorts: string[] = data?.bomPorts ?? [];
  const allPorts: string[] = data?.allPorts ?? [];
  const otherPorts = useMemo(() => allPorts.filter((p) => !bomPorts.includes(p)), [allPorts, bomPorts]);
  const leaderboard = useMemo(() => {
    const rows: any[] = [...(data?.leaderboard ?? [])];
    if (donorSort === "heavy") rows.sort((a, b) => b.heavyShot - a.heavyShot || b.totalShot - a.totalShot);
    else if (donorSort === "saxon") rows.sort((a, b) => b.saxonShot - a.saxonShot || b.totalShot - a.totalShot);
    else rows.sort((a, b) => b.totalShot - a.totalShot || a.rank - b.rank);
    return rows;
  }, [data, donorSort]);

  const discordBoardUrl =
    data?.board && data?.guildId
      ? `https://discord.com/channels/${data.guildId}/${data.board.channelId}/${data.board.messageId}`
      : data?.guildId && data?.channelId
        ? `https://discord.com/channels/${data.guildId}/${data.channelId}`
        : null;

  async function handleDonate(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number(String(amount).replace(/[,\s_]/g, ""));
    if (!Number.isInteger(numeric) || numeric < 1) {
      setNotice({ kind: "err", text: "Enter a valid whole number amount of shot donated." });
      return;
    }
    if (!portName.trim()) {
      setNotice({ kind: "err", text: "Choose which BOM fort you deposited into." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await winterApi("/donations", {
        method: "POST",
        body: JSON.stringify({ ammoType, amount: numeric, portName: portName.trim(), note: note.trim() }),
      });
      setNote("");
      await refresh();
      setNotice({
        kind: "ok",
        text: `Logged ${fmt(numeric)} ${ammoType === "HEAVY_SHOT" ? "Heavy Shot" : "Saxon Shot"} at ${portName}. Discord leaderboard embed is updating.`,
      });
    } catch (err: any) {
      setNotice({ kind: "err", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleVoid(id: string) {
    if (!window.confirm("Remove this donation record from the leaderboard and Discord embed?")) return;
    setBusy(true);
    setNotice(null);
    try {
      await winterApi(`/donations/${id}`, { method: "DELETE" });
      await refresh();
      setNotice({ kind: "ok", text: "Donation removed and leaderboard updated." });
    } catch (err: any) {
      setNotice({ kind: "err", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncBoard() {
    setBusy(true);
    setNotice(null);
    try {
      await winterApi("/admin/sync-board", { method: "POST", body: JSON.stringify({}) });
      setNotice({ kind: "ok", text: "Queued refresh of the Discord Winter Event leaderboard embed." });
    } catch (err: any) {
      setNotice({ kind: "err", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const farmingGroups: Array<"Elf Ships" | "Whales" | "Fishing"> = ["Elf Ships", "Whales", "Fishing"];

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroLeft}>
          <img src="/branding/winter/sea-goat.webp" alt="Sea Goat currency" className={styles.heroIcon} width={64} height={64} />
          <div>
            <span className={styles.eyebrow}>WORLD OF SEA BATTLE · WINTER EVENT</span>
            <h1>Winter Event Hub</h1>
            <p>
              Plan your Sea Goat shopping list with the <b>Winter Event Calculator</b>, compare the best-value bundles,
              and track BOM fort <b>Heavy Shot &amp; Saxon Shot</b> donations synced live to Discord.
            </p>
          </div>
        </div>
        <div className={styles.heroStats}>
          <div className={styles.miniStat}>
            <small>Heavy Shot Donated</small>
            <b>{fmt(data?.totals?.heavyShot ?? 0)}</b>
          </div>
          <div className={styles.miniStat}>
            <small>Saxon Shot Donated</small>
            <b>{fmt(data?.totals?.saxonShot ?? 0)}</b>
          </div>
          <div className={styles.miniStat}>
            <small>Contributors</small>
            <b>{fmt(data?.totals?.donorCount ?? 0)}</b>
          </div>
        </div>
      </header>

      <nav className={styles.tabs} role="tablist" aria-label="Winter Event sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "calculator"}
          className={tab === "calculator" ? styles.tabActive : styles.tab}
          onClick={() => setTab("calculator")}
        >
          <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIcon} width={18} height={18} />
          Winter Event Calculator
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "value"}
          className={tab === "value" ? styles.tabActive : styles.tab}
          onClick={() => setTab("value")}
        >
          Best Bang for Your Buck
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "donations"}
          className={tab === "donations" ? styles.tabActive : styles.tab}
          onClick={() => setTab("donations")}
        >
          Fort Shot Donations ({fmt(data?.totals?.depositCount ?? 0)})
        </button>
      </nav>

      {notice && (
        <div className={notice.kind === "ok" ? styles.noticeOk : styles.noticeErr} role="status">
          {notice.text}
        </div>
      )}

      {tab === "calculator" && (
        <>
          <div className={styles.calcLayout}>
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h2>Winter Event Calculator</h2>
                  <p className={styles.muted}>
                    Add items from the Sea Goat shop to calculate total Sea Goats, exact bundle yields, and farming runs needed.
                  </p>
                </div>
                {summary.totalSelections > 0 && (
                  <button type="button" className="outlineButton" onClick={() => setCart({})}>
                    Clear Cart ({summary.totalSelections})
                  </button>
                )}
              </div>

              <div className={styles.filterBar}>
                <input
                  type="search"
                  className={styles.searchInput}
                  placeholder="Search shop items (Saxon, Battle Mark, La Empresa...)"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={category === cat ? styles.pillActive : styles.pill}
                    onClick={() => setCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className={styles.shopGrid}>
                {filteredItems.map((item) => {
                  const qty = cart[item.id] ?? 0;
                  const bestBonus = bestItemIds.get(item.id);
                  return (
                    <article key={item.id} className={`${styles.shopItem} ${qty > 0 ? styles.shopItemSelected : ""}`}>
                      <div className={styles.shopItemTop}>
                        <div>
                          <div className={styles.shopItemName}>{item.name}</div>
                          <div className={styles.shopItemMeta}>
                            <span className={styles.catTag}>{item.category}</span>
                            {bestBonus !== undefined && (
                              <span className={styles.bestBadge}>Best Value +{bestBonus.toFixed(1)}%</span>
                            )}
                            {item.note && <span>{item.note}</span>}
                          </div>
                        </div>
                        <span className={styles.priceBadge}>
                          <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIcon} width={18} height={18} />
                          {fmt(item.price)}
                        </span>
                      </div>

                      {qty > 0 && (
                        <div className={styles.lineSub}>
                          {qty}× = <b>{fmt(qty * item.price)}</b> Sea Goats
                          {item.repeatable && item.yieldAmount > 1 && (
                            <>
                              {" "}
                              → <b>{fmt(qty * item.yieldAmount)} {item.yieldUnit}</b>
                            </>
                          )}
                        </div>
                      )}

                      <div className={styles.controlsRow}>
                        <div className={styles.stepper}>
                          <button
                            type="button"
                            className={styles.stepBtn}
                            aria-label={`Remove one ${item.name}`}
                            onClick={() => addQty(item.id, -1, item.repeatable)}
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={item.repeatable ? 999 : 1}
                            className={styles.qtyInput}
                            aria-label={`Quantity for ${item.name}`}
                            value={qty}
                            onChange={(e) => setQty(item.id, Number(e.target.value), item.repeatable)}
                          />
                          <button
                            type="button"
                            className={styles.stepBtn}
                            aria-label={`Add one ${item.name}`}
                            onClick={() => addQty(item.id, 1, item.repeatable)}
                          >
                            +
                          </button>
                        </div>
                        {item.repeatable ? (
                          <div className={styles.quickAdd}>
                            <button type="button" className={styles.stepBtn} onClick={() => addQty(item.id, 5, true)}>
                              +5
                            </button>
                            <button type="button" className={styles.stepBtn} onClick={() => addQty(item.id, 10, true)}>
                              +10
                            </button>
                          </div>
                        ) : (
                          <span className={styles.muted} style={{ fontSize: "0.72rem" }}>
                            One-time unlock
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <aside className={styles.sidebar}>
              <section className={styles.card}>
                <div className={styles.cardHead}>
                  <h2>Your Sea Goat Total</h2>
                </div>
                <div className={styles.totalBox}>
                  <div className={styles.totalTile}>
                    <small>Cart Total</small>
                    <div className={styles.totalVal}>
                      <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIconLg} width={24} height={24} />
                      {fmt(summary.totalSeaGoats)}
                    </div>
                  </div>
                  <div className={`${styles.totalTile} ${styles.totalTileAccent}`}>
                    <small>Still Needed</small>
                    <div className={styles.totalVal}>
                      <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIconLg} width={24} height={24} />
                      {fmt(summary.remainingSeaGoats)}
                    </div>
                  </div>
                </div>
                <label className={styles.ownedRow}>
                  <span>Sea Goats you already own</span>
                  <input
                    type="number"
                    min={0}
                    max={999999}
                    className={styles.ownedInput}
                    value={ownedGoats}
                    onChange={(e) => setOwnedGoats(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  />
                </label>

                {summary.yieldTotals.length > 0 && (
                  <>
                    <h3 style={{ margin: "0.35rem 0 0", fontSize: "0.86rem", color: "var(--cc-text-soft)" }}>
                      Exact Items You Will Receive
                    </h3>
                    <ul className={styles.yieldList}>
                      {summary.yieldTotals.map((y) => (
                        <li key={y.key} className={styles.yieldRow}>
                          <span>
                            {y.label} <small className={styles.muted}>({y.packs}× pack{y.packs === 1 ? "" : "s"})</small>
                          </span>
                          <b>{fmt(y.totalYield)}</b>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {summary.upgradeTips.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                    {summary.upgradeTips.map((tip, i) => (
                      <div key={i} className={styles.tipBox}>
                        💡 {tip.message}
                      </div>
                    ))}
                  </div>
                )}

                {summary.lineItems.length > 0 ? (
                  <>
                    <h3 style={{ margin: "0.35rem 0 0", fontSize: "0.86rem" }}>Selected Items ({summary.lineItems.length})</h3>
                    <ul className={styles.cartList}>
                      {summary.lineItems.map((line) => (
                        <li key={line.item.id} className={styles.cartRow}>
                          <span>
                            <b>{line.qty}×</b> {line.item.name}
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", whiteSpace: "nowrap" }}>
                            <b>{fmt(line.totalSeaGoats)}</b>
                            <button
                              type="button"
                              className={styles.removeBtn}
                              aria-label={`Remove ${line.item.name}`}
                              onClick={() => setQty(line.item.id, 0, line.item.repeatable)}
                            >
                              ✕
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className={styles.muted}>
                    Click <b>+</b> or <b>+10</b> on any shop item to start calculating your Sea Goats and ammo/item yields.
                  </p>
                )}
              </section>
            </aside>
          </div>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>How Much Farming Do You Need?</h2>
                <p className={styles.muted}>
                  Estimated average runs needed for <b>{fmt(summary.remainingSeaGoats)} Sea Goats</b> (range shows lucky max drops – unlucky min drops).
                </p>
              </div>
              <span className={styles.priceBadge}>
                <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIcon} width={18} height={18} />
                {fmt(summary.remainingSeaGoats)} needed
              </span>
            </div>

            {farmingGroups.map((groupName) => (
              <div key={groupName} style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                <h3 style={{ margin: 0, fontSize: "0.85rem", color: "var(--cc-info)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                  {groupName}
                </h3>
                <div className={styles.farmGrid}>
                  {farming
                    .filter((e) => e.activity.group === groupName)
                    .map(({ activity, avgRuns, bestCaseRuns, worstCaseRuns }) => (
                      <div key={activity.id} className={styles.farmCard}>
                        <span className={styles.farmGroup}>
                          {activity.min}–{activity.max} Sea Goats (avg {activity.avg})
                        </span>
                        <span className={styles.farmName}>{activity.name}</span>
                        <span className={styles.farmAvg}>
                          {summary.remainingSeaGoats > 0 ? `~${fmt(avgRuns)} ${activity.unitLabel}` : "0 needed"}
                        </span>
                        <span className={styles.farmRange}>
                          {summary.remainingSeaGoats > 0
                            ? `Range: ${fmt(bestCaseRuns)} (lucky) – ${fmt(worstCaseRuns)} (unlucky)`
                            : "You already have enough Sea Goats!"}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {tab === "value" && (
        <>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>Best Bang for Your Buck — Save Up vs. Buy Small</h2>
                <p className={styles.muted}>
                  Every multi-tier bundle in the Winter Event shop rewards saving up for the largest pack. Here is the exact value per Sea Goat.
                </p>
              </div>
            </div>
            <div className={styles.valueGrid}>
              {valueGroups.map((group) => {
                const maxPerGoat = group.bestTier.unitsPerGoat;
                return (
                  <article key={group.groupKey} className={styles.valueCard}>
                    <div className={styles.cardHead}>
                      <h3 style={{ margin: 0, fontSize: "1.02rem" }}>{group.label}</h3>
                      <span className={styles.bestBadge}>Best: {group.bestTier.item.name}</span>
                    </div>
                    <div className={styles.valueVerdict}>{group.verdict}</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.48rem" }}>
                      {group.tiers.map((tier) => {
                        const pct = Math.max(8, Math.round((tier.unitsPerGoat / maxPerGoat) * 100));
                        return (
                          <div
                            key={tier.item.id}
                            className={`${styles.tierRow} ${tier.isBestValue ? styles.tierRowBest : ""}`}
                          >
                            <div className={styles.tierTop}>
                              <span>
                                <b>{tier.item.name}</b>{" "}
                                {tier.isBestValue && <span className={styles.bestBadge}>BEST</span>}
                              </span>
                              <span className={styles.priceBadge}>
                                <img src="/branding/winter/sea-goat.webp" alt="" className={styles.goatIcon} width={16} height={16} />
                                {fmt(tier.item.price)}
                              </span>
                            </div>
                            <div className={styles.tierBarTrack}>
                              <div
                                className={`${styles.tierBarFill} ${tier.isBestValue ? styles.tierBarFillBest : ""}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className={styles.tierMeta}>
                              <span>
                                <b>{tier.unitsPerGoat}</b> {group.unitShort} / Sea Goat ({tier.goatsPerUnit.toFixed(3)} SG each)
                              </span>
                              <span>
                                {tier.bonusVsSmallestPct > 0
                                  ? `+${tier.bonusVsSmallestPct.toFixed(1)}% vs smallest`
                                  : "Baseline pack"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>Single-Tier Consumables &amp; Ammo Reference</h2>
                <p className={styles.muted}>These items only come in one pack size, so buy them whenever you need them.</p>
              </div>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className={styles.num}>Price (Sea Goats)</th>
                    <th className={styles.num}>Yield per Purchase</th>
                    <th className={styles.num}>Yield per Sea Goat</th>
                  </tr>
                </thead>
                <tbody>
                  {CONSUMABLE_REF.map((c) => (
                    <tr key={c.name}>
                      <td><b>{c.name}</b></td>
                      <td className={styles.num}>{fmt(c.price)}</td>
                      <td className={styles.num}>{fmt(c.yieldAmount)} {c.unit}</td>
                      <td className={styles.num}>{c.perGoat}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === "donations" && (
        <div className={styles.donateGrid}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>Log Fort Shot Deposit</h2>
                <p className={styles.muted}>
                  Deposit Heavy Shot or Saxon Shot into any BOM-owned fort, then log it here.
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleDonate(e)} style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              <div className={styles.ammoToggle} role="group" aria-label="Ammo type">
                <button
                  type="button"
                  className={ammoType === "SAXON_SHOT" ? styles.ammoBtnActive : styles.ammoBtn}
                  onClick={() => setAmmoType("SAXON_SHOT")}
                >
                  Saxon Shot
                </button>
                <button
                  type="button"
                  className={ammoType === "HEAVY_SHOT" ? styles.ammoBtnActive : styles.ammoBtn}
                  onClick={() => setAmmoType("HEAVY_SHOT")}
                >
                  Heavy Shot
                </button>
              </div>

              <label className={styles.formField}>
                BOM Fort Deposited Into
                <select required value={portName} onChange={(e) => setPortName(e.target.value)}>
                  <option value="">Choose a port fort…</option>
                  {bomPorts.length > 0 && (
                    <optgroup label="BOM-Owned Forts">
                      {bomPorts.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherPorts.length > 0 && (
                    <optgroup label="Other Ports">
                      {otherPorts.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>

              <label className={styles.formField}>
                Amount Donated
                <input
                  type="number"
                  required
                  min={1}
                  max={10000000}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="e.g. 8000"
                />
              </label>

              <div className={styles.quickChips}>
                {DONATE_PRESETS.map((n) => (
                  <button key={n} type="button" className={styles.stepBtn} onClick={() => setAmount(String(n))}>
                    {fmt(n)}
                  </button>
                ))}
              </div>

              <label className={styles.formField}>
                Note (optional)
                <input
                  type="text"
                  maxLength={240}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional deposit note"
                />
              </label>

              <button type="submit" className="goldButton" disabled={busy}>
                {busy ? "Logging…" : `Log ${ammoType === "HEAVY_SHOT" ? "Heavy Shot" : "Saxon Shot"} Deposit`}
              </button>
            </form>

            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", paddingTop: "0.4rem", borderTop: "1px solid rgba(255,255,255,0.08)" }}>
              {discordBoardUrl && (
                <a href={discordBoardUrl} target="_blank" rel="noreferrer" className="outlineButton">
                  View Discord Leaderboard
                </a>
              )}
              {data?.me?.isAdmin && (
                <button type="button" className="outlineButton" disabled={busy} onClick={() => void handleSyncBoard()}>
                  Refresh Discord Embed
                </button>
              )}
            </div>
          </section>

          <div style={{ display: "flex", flexDirection: "column", gap: "1.1rem", minWidth: 0 }}>
            <section className={styles.card}>
              <div className={styles.kpiStrip}>
                <div className={styles.kpiCard}>
                  <small>Total Heavy Shot</small>
                  <b>{fmt(data?.totals?.heavyShot ?? 0)}</b>
                </div>
                <div className={styles.kpiCard}>
                  <small>Total Saxon Shot</small>
                  <b>{fmt(data?.totals?.saxonShot ?? 0)}</b>
                </div>
                <div className={styles.kpiCard}>
                  <small>Combined Total</small>
                  <b>{fmt(data?.totals?.totalShot ?? 0)}</b>
                </div>
                <div className={styles.kpiCard}>
                  <small>Your Rank / Total</small>
                  <b>
                    {data?.me?.rank ? `#${data.me.rank}` : "—"} · {fmt(data?.me?.totalShot ?? 0)}
                  </b>
                </div>
              </div>

              {(data?.fortTotals ?? []).length > 0 && (
                <>
                  <h3 style={{ margin: "0.2rem 0 0", fontSize: "0.92rem" }}>BOM Fort Stockpile</h3>
                  <div className={styles.fortGrid}>
                    {(data?.fortTotals ?? []).map((f: any) => (
                      <div key={f.portName} className={styles.fortCard}>
                        <b>{f.portName}</b>
                        <span>
                          {fmt(f.totalShot)} total ({fmt(f.heavyShot)} H / {fmt(f.saxonShot)} S)
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Top Donors Leaderboard</h2>
                <div className={styles.filterBar}>
                  {(
                    [
                      ["total", "Combined"],
                      ["heavy", "Heavy Shot"],
                      ["saxon", "Saxon Shot"],
                    ] as Array<[DonorSort, string]>
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={donorSort === k ? styles.pillActive : styles.pill}
                      onClick={() => setDonorSort(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Captain</th>
                      <th className={styles.num}>Heavy Shot</th>
                      <th className={styles.num}>Saxon Shot</th>
                      <th className={styles.num}>Total</th>
                      <th>Forts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((r, i) => (
                      <tr key={r.userId}>
                        <td>{i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}</td>
                        <td><b>{r.displayName}</b></td>
                        <td className={styles.num}>{fmt(r.heavyShot)}</td>
                        <td className={styles.num}>{fmt(r.saxonShot)}</td>
                        <td className={styles.num}><b>{fmt(r.totalShot)}</b></td>
                        <td className={styles.muted}>{r.forts?.join(", ") || "—"}</td>
                      </tr>
                    ))}
                    {!leaderboard.length && (
                      <tr>
                        <td colSpan={6} className={styles.muted}>
                          No fort shot donations logged yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2>Recent Deposits</h2>
              </div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Captain</th>
                      <th>Type</th>
                      <th className={styles.num}>Amount</th>
                      <th>Fort</th>
                      <th>Note</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.recentDeposits ?? []).map((d: any) => (
                      <tr key={d.id}>
                        <td className={styles.muted}>{new Date(d.createdAt).toLocaleString()}</td>
                        <td><b>{d.displayName}</b></td>
                        <td>{d.ammoType === "HEAVY_SHOT" ? "Heavy Shot" : "Saxon Shot"}</td>
                        <td className={styles.num}><b>{fmt(d.amount)}</b></td>
                        <td>{d.portName}</td>
                        <td className={styles.muted}>{d.note || "—"}</td>
                        <td className={styles.num}>
                          {d.canDelete && (
                            <button
                              type="button"
                              className={styles.removeBtn}
                              disabled={busy}
                              onClick={() => void handleVoid(d.id)}
                            >
                              Undo
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!(data?.recentDeposits ?? []).length && (
                      <tr>
                        <td colSpan={7} className={styles.muted}>
                          No deposits recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
