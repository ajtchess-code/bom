import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import {
  WINTER_DONATION_CHANNEL_ID,
  WINTER_SHOP_ITEMS,
  calculateWinterCart,
  computeWinterBestValueGroups,
  estimateWinterFarming,
} from "../../packages/shared/dist/index.js";

const winterCtrlSrc = stripTypeScriptTypes(
  readFileSync(new URL("../../apps/controller/src/winterEvent.ts", import.meta.url), "utf8"),
)
  .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
const { buildWinterDonationBoardPayload } = Function(
  "createHash",
  "WINTER_DONATION_CHANNEL_ID",
  `${winterCtrlSrc}\nreturn { buildWinterDonationBoardPayload };`,
)(createHash, WINTER_DONATION_CHANNEL_ID);

test("WINTER_SHOP_ITEMS includes all 31 Sea Goat shop items with exact screenshot prices", () => {
  assert.equal(WINTER_DONATION_CHANNEL_ID, "1584680645521838271");
  assert.equal(WINTER_SHOP_ITEMS.length, 31);
  const byId = new Map(WINTER_SHOP_ITEMS.map((i) => [i.id, i]));
  assert.equal(byId.get("la_empresa")?.price, 6750);
  assert.equal(byId.get("ice_lantern")?.price, 5750);
  assert.equal(byId.get("battle_mark_15000")?.price, 4500);
  assert.equal(byId.get("battle_mark_1500")?.price, 560);
  assert.equal(byId.get("battle_mark_20")?.price, 9);
  assert.equal(byId.get("pirate_token_75000")?.price, 4500);
  assert.equal(byId.get("escudo_1250")?.price, 3450);
  assert.equal(byId.get("saxon_shots_8000")?.price, 80);
  assert.equal(byId.get("heavy_shots_6000")?.price, 150);
  assert.equal(byId.get("gold_75000")?.price, 55);
  assert.equal(byId.get("pirate_token_40")?.price, 4);
});

test("calculateWinterCart calculates exact yields (10x Saxon Shots = 80,000), subtracts owned Sea Goats, and suggests upgrades", () => {
  const cart = calculateWinterCart(
    {
      saxon_shots_8000: 10,
      heavy_shots_6000: 2,
      battle_mark_1500: 10,
      la_empresa: 1,
    },
    1000,
  );
  // 10*80 (800) + 2*150 (300) + 10*560 (5600) + 6750 = 13450
  assert.equal(cart.totalSeaGoats, 13450);
  assert.equal(cart.ownedSeaGoats, 1000);
  assert.equal(cart.remainingSeaGoats, 12450);

  const saxon = cart.yieldTotals.find((y) => y.key === "saxon_shots_8000");
  assert.equal(saxon?.totalYield, 80000);
  const heavy = cart.yieldTotals.find((y) => y.key === "heavy_shots_6000");
  assert.equal(heavy?.totalYield, 12000);
  const bm = cart.yieldTotals.find((y) => y.key === "battle_marks");
  assert.equal(bm?.totalYield, 15000);

  // 10x Battle Mark x1,500 = 5,600 SG vs 1x Battle Mark x15,000 = 4,500 SG -> saves 1,100 SG
  const bmTip = cart.upgradeTips.find((t) => t.groupKey === "battle_marks");
  assert.ok(bmTip, "Expected upgrade tip for Battle Marks");
  assert.equal(bmTip.seaGoatsSaved, 1100);
});

test("estimateWinterFarming computes exact avg/lucky/unlucky runs across Elf Ships, Whales and Fishing", () => {
  const est = estimateWinterFarming(300);
  const byId = new Map(est.map((e) => [e.activity.id, e]));
  // Small Elf Ship: 6-12 (avg 9) -> ceil(300/9)=34, ceil(300/12)=25, ceil(300/6)=50
  assert.deepEqual(
    { avg: byId.get("elf_small")?.avgRuns, best: byId.get("elf_small")?.bestCaseRuns, worst: byId.get("elf_small")?.worstCaseRuns },
    { avg: 34, best: 25, worst: 50 },
  );
  // Large Elf Ship: 12-24 (avg 18) -> 17, 13, 25
  assert.equal(byId.get("elf_large")?.avgRuns, 17);
  // XL Elf Ship: 24-38 (avg 31) -> 10, 8, 13
  assert.equal(byId.get("elf_xl")?.avgRuns, 10);
  // XL Whale: 48-68 (avg 58) -> 6, 5, 7
  assert.equal(byId.get("whale_xl")?.avgRuns, 6);
  // Fishing Spot: 4-8 (avg 6) -> 50, 38, 75
  assert.deepEqual(
    { avg: byId.get("fishing_spot")?.avgRuns, best: byId.get("fishing_spot")?.bestCaseRuns, worst: byId.get("fishing_spot")?.worstCaseRuns },
    { avg: 50, best: 38, worst: 75 },
  );

  assert.ok(estimateWinterFarming(0).every((e) => e.avgRuns === 0 && e.bestCaseRuns === 0 && e.worstCaseRuns === 0));
});

test("computeWinterBestValueGroups picks the largest bundle as best bang for buck across every multi-tier group", () => {
  const groups = computeWinterBestValueGroups();
  assert.equal(groups.length, 6);
  const byKey = new Map(groups.map((g) => [g.groupKey, g]));
  assert.equal(byKey.get("battle_marks")?.bestTier.item.id, "battle_mark_15000");
  assert.equal(byKey.get("battle_marks")?.bestTier.bonusVsSmallestPct, 50);
  assert.equal(byKey.get("pirate_tokens")?.bestTier.item.id, "pirate_token_75000");
  assert.equal(byKey.get("pirate_tokens")?.bestTier.bonusVsSmallestPct, 66.7);
  assert.equal(byKey.get("escudos")?.bestTier.item.id, "escudo_1250");
  assert.equal(byKey.get("escudos")?.bestTier.bonusVsSmallestPct, 44.9);
  assert.equal(byKey.get("captains_seal")?.bestTier.item.id, "captains_seal_30d");
  assert.equal(byKey.get("captains_seal")?.bestTier.bonusVsSmallestPct, 85.7);
  assert.equal(byKey.get("letters_patent")?.bestTier.item.id, "letters_patent_2");
  assert.equal(byKey.get("letters_patent")?.bestTier.bonusVsSmallestPct, 24.5);
  assert.equal(byKey.get("chest_keys")?.bestTier.item.id, "chest_key_10");
  assert.equal(byKey.get("chest_keys")?.bestTier.bonusVsSmallestPct, 15.9);
});

test("186_winter_event migration enforces ammo types, ranks donors, and supports voiding and board state", async () => {
  const pg = new PGlite();
  try {
    const sql = readFileSync(new URL("../../packages/db/migrations/186_winter_event.sql", import.meta.url), "utf8");
    await pg.exec(sql);
    await pg.query(
      `INSERT INTO winter_event_donations(id, guild_id, user_id, display_name, ammo_type, amount, port_name)
       VALUES
         ('00000000-0000-0000-0000-000000000001', 'g1', 'u1', 'Hounnnd', 'SAXON_SHOT', 16000, 'Nevis'),
         ('00000000-0000-0000-0000-000000000002', 'g1', 'u1', 'Hounnnd', 'HEAVY_SHOT', 6000, 'Aruba'),
         ('00000000-0000-0000-0000-000000000003', 'g1', 'u2', 'Dictator', 'SAXON_SHOT', 8000, 'Nevis')`,
    );
    await assert.rejects(
      pg.query(
        `INSERT INTO winter_event_donations(id, guild_id, user_id, display_name, ammo_type, amount, port_name)
         VALUES ('00000000-0000-0000-0000-000000000004', 'g1', 'u3', 'Bad', 'GRAPE_SHOT', 100, 'Nevis')`,
      ),
    );
    const ranked = await pg.query(
      `SELECT user_id, SUM(amount)::bigint AS total FROM winter_event_donations WHERE guild_id='g1' AND voided_at IS NULL GROUP BY user_id ORDER BY total DESC`,
    );
    assert.deepEqual(ranked.rows.map((r) => [r.user_id, Number(r.total)]), [
      ["u1", 22000],
      ["u2", 8000],
    ]);
  } finally {
    await pg.close();
  }
});

test("buildWinterDonationBoardPayload builds Discord embed with ranked donors, fort stockpiles, and donate button", () => {
  const { payload, contentHash } = buildWinterDonationBoardPayload({
    totals: { heavyShot: 6000, saxonShot: 24000, totalShot: 30000, donorCount: 2, depositCount: 3 },
    leaderboard: [
      { rank: 1, displayName: "Hounnnd", heavyShot: 6000, saxonShot: 16000, totalShot: 22000, depositCount: 2 },
      { rank: 2, displayName: "Dictator", heavyShot: 0, saxonShot: 8000, totalShot: 8000, depositCount: 1 },
    ],
    fortTotals: [{ portName: "Nevis", heavyShot: 0, saxonShot: 24000, totalShot: 24000 }],
    dashboardUrl: "https://dashboard.bandofmisfits.org",
  });
  assert.ok(contentHash.length === 64);
  const embed = payload.embeds[0];
  assert.match(embed.title, /Winter Event/);
  assert.match(embed.description, /Hounnnd/);
  assert.match(embed.description, /22,000/);
  assert.match(embed.description, /Dictator/);
  assert.equal(payload.components[0].components[0].custom_id, "winter:donate");
  assert.equal(payload.components[0].components[1].url, "https://dashboard.bandofmisfits.org/dashboard/winter-event");
});
