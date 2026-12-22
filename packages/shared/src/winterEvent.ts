export const WINTER_DONATION_CHANNEL_ID = "1584680645521838271";

export type WinterShopCategory = "Ammo & Currencies" | "Valuables" | "Designs";

export type WinterValueGroupKey =
  | "battle_marks"
  | "pirate_tokens"
  | "escudos"
  | "captains_seal"
  | "letters_patent"
  | "chest_keys";

export type WinterShopItem = {
  id: string;
  name: string;
  category: WinterShopCategory;
  price: number;
  yieldAmount: number;
  yieldUnit: string;
  valueGroup?: WinterValueGroupKey;
  repeatable: boolean;
  /** Short hint displayed under the item name in the calculator. */
  note?: string;
};

export const WINTER_SHOP_ITEMS: readonly WinterShopItem[] = [
  // Designs & flagship items
  { id: "la_empresa", name: "La Empresa", category: "Designs", price: 6750, yieldAmount: 1, yieldUnit: "ship", repeatable: false, note: "Event ship" },
  { id: "ice_lantern", name: "Ice Lantern", category: "Designs", price: 5750, yieldAmount: 1, yieldUnit: "item", repeatable: false, note: "Rare event lantern" },

  // Top-tier bundles
  { id: "battle_mark_15000", name: "Battle Mark x15,000", category: "Ammo & Currencies", price: 4500, yieldAmount: 15000, yieldUnit: "Battle Marks", valueGroup: "battle_marks", repeatable: true },
  { id: "pirate_token_75000", name: "Pirate Token x75,000", category: "Ammo & Currencies", price: 4500, yieldAmount: 75000, yieldUnit: "Pirate Tokens", valueGroup: "pirate_tokens", repeatable: true },
  { id: "escudo_1250", name: "Escudo x1,250", category: "Ammo & Currencies", price: 3450, yieldAmount: 1250, yieldUnit: "Escudos", valueGroup: "escudos", repeatable: true },
  { id: "letters_patent_2", name: "Letters Patent (+1 Elite Status Level) x2", category: "Valuables", price: 2650, yieldAmount: 2, yieldUnit: "Letters Patent", valueGroup: "letters_patent", repeatable: true },

  // Paints & cosmetics
  { id: "iberia_silver_shadow", name: "Iberia Silver Shadow Paint", category: "Designs", price: 2250, yieldAmount: 1, yieldUnit: "paint", repeatable: false },
  { id: "san_leandro_crowned_galleon", name: "San Leandro Crowned Galleon Paint", category: "Designs", price: 2250, yieldAmount: 1, yieldUnit: "paint", repeatable: false },
  { id: "montanes_white_triumph", name: "Montanes White Triumph Paint", category: "Designs", price: 2250, yieldAmount: 1, yieldUnit: "paint", repeatable: false },

  // Mid-tier bundles & valuables
  { id: "captains_seal_30d", name: "30 days of Captain's Seal", category: "Valuables", price: 2100, yieldAmount: 30, yieldUnit: "days of Captain's Seal", valueGroup: "captains_seal", repeatable: true },
  { id: "letters_patent_1", name: "Letters Patent (+1 Elite Status Level) x1", category: "Valuables", price: 1650, yieldAmount: 1, yieldUnit: "Letters Patent", valueGroup: "letters_patent", repeatable: true },
  { id: "imperial_blueprint_1", name: "Imperial Blueprint x1", category: "Valuables", price: 1500, yieldAmount: 1, yieldUnit: "Imperial Blueprint", repeatable: true },
  { id: "tie_long_golden_pagoda", name: "Tie Long Golden Pagoda Paint", category: "Designs", price: 1500, yieldAmount: 1, yieldUnit: "paint", repeatable: false },
  { id: "pirate_token_15000", name: "Pirate Token x15,000", category: "Ammo & Currencies", price: 1125, yieldAmount: 15000, yieldUnit: "Pirate Tokens", valueGroup: "pirate_tokens", repeatable: true },
  { id: "bear_guard_decal", name: "Bear Guard Decal", category: "Designs", price: 1040, yieldAmount: 1, yieldUnit: "decal", repeatable: false },
  { id: "eagle_figurehead", name: "Eagle Figurehead", category: "Designs", price: 965, yieldAmount: 1, yieldUnit: "figurehead", repeatable: false },
  { id: "captains_seal_7d", name: "7 days of Captain's Seal", category: "Valuables", price: 765, yieldAmount: 7, yieldUnit: "days of Captain's Seal", valueGroup: "captains_seal", repeatable: true },
  { id: "pearls_125", name: "125 Pearls", category: "Valuables", price: 740, yieldAmount: 125, yieldUnit: "Pearls", repeatable: true },
  { id: "escudo_180", name: "Escudo x180", category: "Ammo & Currencies", price: 620, yieldAmount: 180, yieldUnit: "Escudos", valueGroup: "escudos", repeatable: true },
  { id: "battle_mark_1500", name: "Battle Mark x1,500", category: "Ammo & Currencies", price: 560, yieldAmount: 1500, yieldUnit: "Battle Marks", valueGroup: "battle_marks", repeatable: true },
  { id: "old_walrus_flag", name: "Old Walrus's Wrath Flag", category: "Designs", price: 390, yieldAmount: 1, yieldUnit: "flag", repeatable: false },
  { id: "captains_seal_3d", name: "3 days of Captain's Seal", category: "Valuables", price: 390, yieldAmount: 3, yieldUnit: "days of Captain's Seal", valueGroup: "captains_seal", repeatable: true },
  { id: "chest_key_10", name: "Chest Key x10", category: "Valuables", price: 345, yieldAmount: 10, yieldUnit: "Chest Keys", valueGroup: "chest_keys", repeatable: true },

  // Consumables & small packs
  { id: "volcanic_ore_3000", name: "Volcanic Ore x3,000", category: "Ammo & Currencies", price: 225, yieldAmount: 3000, yieldUnit: "Volcanic Ore", repeatable: true },
  { id: "heavy_shots_6000", name: "Heavy Shots x6,000", category: "Ammo & Currencies", price: 150, yieldAmount: 6000, yieldUnit: "Heavy Shots", repeatable: true },
  { id: "saxon_shots_8000", name: "Saxon Shots x8,000", category: "Ammo & Currencies", price: 80, yieldAmount: 8000, yieldUnit: "Saxon Shots", repeatable: true },
  { id: "gold_75000", name: "75,000 Gold", category: "Ammo & Currencies", price: 55, yieldAmount: 75000, yieldUnit: "Gold", repeatable: true },
  { id: "chest_key_1", name: "Chest Key x1", category: "Valuables", price: 40, yieldAmount: 1, yieldUnit: "Chest Key", valueGroup: "chest_keys", repeatable: true },
  { id: "battle_mark_20", name: "Battle Mark x20", category: "Ammo & Currencies", price: 9, yieldAmount: 20, yieldUnit: "Battle Marks", valueGroup: "battle_marks", repeatable: true },
  { id: "escudo_1", name: "Escudo x1", category: "Ammo & Currencies", price: 4, yieldAmount: 1, yieldUnit: "Escudo", valueGroup: "escudos", repeatable: true },
  { id: "pirate_token_40", name: "Pirate Token x40", category: "Ammo & Currencies", price: 4, yieldAmount: 40, yieldUnit: "Pirate Tokens", valueGroup: "pirate_tokens", repeatable: true },
] as const;

export const WINTER_VALUE_GROUP_LABELS: Record<WinterValueGroupKey, { label: string; unitPlural: string; unitShort: string }> = {
  battle_marks: { label: "Battle Marks", unitPlural: "Battle Marks", unitShort: "BM" },
  pirate_tokens: { label: "Pirate Tokens", unitPlural: "Pirate Tokens", unitShort: "PT" },
  escudos: { label: "Escudos", unitPlural: "Escudos", unitShort: "Esc" },
  captains_seal: { label: "Captain's Seal", unitPlural: "days", unitShort: "day" },
  letters_patent: { label: "Letters Patent (+1 Elite)", unitPlural: "patents", unitShort: "patent" },
  chest_keys: { label: "Chest Keys", unitPlural: "keys", unitShort: "key" },
};

export type WinterFarmingActivity = {
  id: string;
  name: string;
  group: "Elf Ships" | "Whales" | "Fishing";
  min: number;
  max: number;
  avg: number;
  unitLabel: string;
};

export const WINTER_FARMING_ACTIVITIES: readonly WinterFarmingActivity[] = [
  { id: "elf_small", name: "Small Elf Ship", group: "Elf Ships", min: 6, max: 12, avg: 9, unitLabel: "kills" },
  { id: "elf_large", name: "Large Elf Ship", group: "Elf Ships", min: 12, max: 24, avg: 18, unitLabel: "kills" },
  { id: "elf_xl", name: "Extra Large Elf Ship", group: "Elf Ships", min: 24, max: 38, avg: 31, unitLabel: "kills" },
  { id: "whale_small", name: "Small Whale", group: "Whales", min: 4, max: 8, avg: 6, unitLabel: "whales" },
  { id: "whale_medium", name: "Medium Whale", group: "Whales", min: 8, max: 16, avg: 12, unitLabel: "whales" },
  { id: "whale_large", name: "Large Whale", group: "Whales", min: 16, max: 32, avg: 24, unitLabel: "whales" },
  { id: "whale_xl", name: "Extra Large Whale", group: "Whales", min: 48, max: 68, avg: 58, unitLabel: "whales" },
  { id: "fishing_spot", name: "Fishing Spot", group: "Fishing", min: 4, max: 8, avg: 6, unitLabel: "spots" },
] as const;

export type WinterValueTier = {
  item: WinterShopItem;
  unitsPerGoat: number;
  goatsPerUnit: number;
  bonusVsSmallestPct: number;
  savingsVsSmallestPct: number;
  isBestValue: boolean;
};

export type WinterValueGroupComparison = {
  groupKey: WinterValueGroupKey;
  label: string;
  unitPlural: string;
  unitShort: string;
  bestTier: WinterValueTier;
  smallestTier: WinterValueTier;
  tiers: WinterValueTier[];
  verdict: string;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeWinterBestValueGroups(): WinterValueGroupComparison[] {
  const order: WinterValueGroupKey[] = [
    "battle_marks",
    "pirate_tokens",
    "escudos",
    "captains_seal",
    "letters_patent",
    "chest_keys",
  ];
  return order.map((groupKey) => {
    const meta = WINTER_VALUE_GROUP_LABELS[groupKey];
    const groupItems = WINTER_SHOP_ITEMS.filter((i) => i.valueGroup === groupKey).sort(
      (a, b) => b.yieldAmount - a.yieldAmount,
    );
    const smallest = groupItems[groupItems.length - 1];
    const worstUnitsPerGoat = smallest.yieldAmount / smallest.price;
    const worstGoatsPerUnit = smallest.price / smallest.yieldAmount;
    const bestUnitsPerGoat = Math.max(...groupItems.map((i) => i.yieldAmount / i.price));

    const tiers: WinterValueTier[] = groupItems.map((item) => {
      const unitsPerGoat = item.yieldAmount / item.price;
      const goatsPerUnit = item.price / item.yieldAmount;
      const bonusVsSmallestPct = round1(((unitsPerGoat / worstUnitsPerGoat) - 1) * 100);
      const savingsVsSmallestPct = round1((1 - goatsPerUnit / worstGoatsPerUnit) * 100);
      return {
        item,
        unitsPerGoat: round2(unitsPerGoat),
        goatsPerUnit: Math.round(goatsPerUnit * 10000) / 10000,
        bonusVsSmallestPct,
        savingsVsSmallestPct,
        isBestValue: Math.abs(unitsPerGoat - bestUnitsPerGoat) < 1e-9,
      };
    });

    const bestTier = tiers.find((t) => t.isBestValue) ?? tiers[0];
    const smallestTier = tiers[tiers.length - 1];
    const midComparison =
      tiers.length >= 3
        ? ` (+${round1(((bestTier.item.yieldAmount / bestTier.item.price) / (tiers[1].item.yieldAmount / tiers[1].item.price) - 1) * 100)}% more than ${tiers[1].item.name})`
        : "";
    const verdict = `Save up for ${bestTier.item.name} — +${bestTier.bonusVsSmallestPct.toFixed(1)}% more ${meta.unitPlural} per Sea Goat than ${smallestTier.item.name}${midComparison}.`;

    return {
      groupKey,
      label: meta.label,
      unitPlural: meta.unitPlural,
      unitShort: meta.unitShort,
      bestTier,
      smallestTier,
      tiers,
      verdict,
    };
  });
}

export type WinterCartLineItem = {
  item: WinterShopItem;
  qty: number;
  totalSeaGoats: number;
  totalYield: number;
};

export type WinterYieldTotal = {
  key: string;
  label: string;
  totalYield: number;
  totalSeaGoats: number;
  packs: number;
};

export type WinterUpgradeTip = {
  groupKey: WinterValueGroupKey;
  fromItemName: string;
  fromQty: number;
  betterItemName: string;
  equivalentBetterQty: number;
  seaGoatsSaved: number;
  message: string;
};

export function calculateWinterCart(quantities: Record<string, number>, ownedSeaGoats = 0) {
  const safeOwned = Math.max(0, Math.floor(Number.isFinite(ownedSeaGoats) ? ownedSeaGoats : 0));
  const lineItems: WinterCartLineItem[] = [];
  const yieldMap = new Map<string, WinterYieldTotal>();
  let totalSeaGoats = 0;
  let totalSelections = 0;

  for (const item of WINTER_SHOP_ITEMS) {
    const rawQty = Number(quantities?.[item.id] ?? 0);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.floor(rawQty) : 0;
    if (!qty) continue;
    const clampedQty = item.repeatable ? Math.min(999, qty) : 1;
    const lineCost = clampedQty * item.price;
    const lineYield = clampedQty * item.yieldAmount;
    totalSeaGoats += lineCost;
    totalSelections += clampedQty;
    lineItems.push({ item, qty: clampedQty, totalSeaGoats: lineCost, totalYield: lineYield });

    if (item.repeatable) {
      const yKey = item.valueGroup ?? item.id;
      const yLabel = item.valueGroup ? WINTER_VALUE_GROUP_LABELS[item.valueGroup].label : item.yieldUnit;
      const existing = yieldMap.get(yKey);
      if (existing) {
        existing.totalYield += lineYield;
        existing.totalSeaGoats += lineCost;
        existing.packs += clampedQty;
      } else {
        yieldMap.set(yKey, { key: yKey, label: yLabel, totalYield: lineYield, totalSeaGoats: lineCost, packs: clampedQty });
      }
    }
  }

  // Upgrade tips when a player picks smaller packs that could be purchased cheaper in a larger tier.
  const valueGroups = computeWinterBestValueGroups();
  const upgradeTips: WinterUpgradeTip[] = [];
  for (const group of valueGroups) {
    const best = group.bestTier.item;
    const bestRate = best.price / best.yieldAmount;
    for (const line of lineItems) {
      if (line.item.valueGroup !== group.groupKey || line.item.id === best.id) continue;
      if (line.totalYield >= best.yieldAmount) {
        const bundles = Math.floor(line.totalYield / best.yieldAmount);
        const remainder = line.totalYield - bundles * best.yieldAmount;
        const estimatedNewCost = bundles * best.price + Math.ceil(remainder * (line.item.price / line.item.yieldAmount));
        const saved = line.totalSeaGoats - estimatedNewCost;
        if (saved > 0) {
          upgradeTips.push({
            groupKey: group.groupKey,
            fromItemName: line.item.name,
            fromQty: line.qty,
            betterItemName: best.name,
            equivalentBetterQty: bundles,
            seaGoatsSaved: saved,
            message: `Swap ${line.qty}× ${line.item.name} for ${bundles}× ${best.name}${remainder > 0 ? " + smaller packs" : ""} to save ${saved.toLocaleString("en-US")} Sea Goats.`,
          });
        }
      } else {
        const proratedDiff = Math.round(line.totalSeaGoats - line.totalYield * bestRate);
        if (proratedDiff > 0 && line.totalSeaGoats >= best.price * 0.35) {
          upgradeTips.push({
            groupKey: group.groupKey,
            fromItemName: line.item.name,
            fromQty: line.qty,
            betterItemName: best.name,
            equivalentBetterQty: 1,
            seaGoatsSaved: proratedDiff,
            message: `Buying ${best.name} is +${group.tiers.find((t) => t.item.id === best.id)?.bonusVsSmallestPct.toFixed(1)}% better value — saving for it saves ~${proratedDiff.toLocaleString("en-US")} Sea Goats per ${line.totalYield.toLocaleString("en-US")} ${group.unitPlural}.`,
          });
        }
      }
    }
  }

  return {
    totalSeaGoats,
    ownedSeaGoats: safeOwned,
    remainingSeaGoats: Math.max(0, totalSeaGoats - safeOwned),
    totalSelections,
    lineItems,
    yieldTotals: [...yieldMap.values()].sort((a, b) => b.totalSeaGoats - a.totalSeaGoats),
    upgradeTips,
  };
}

export type WinterFarmingEstimate = {
  activity: WinterFarmingActivity;
  avgRuns: number;
  bestCaseRuns: number;
  worstCaseRuns: number;
};

export function estimateWinterFarming(remainingSeaGoats: number): WinterFarmingEstimate[] {
  const rem = Math.max(0, Math.ceil(Number.isFinite(remainingSeaGoats) ? remainingSeaGoats : 0));
  return WINTER_FARMING_ACTIVITIES.map((activity) => ({
    activity,
    avgRuns: rem > 0 ? Math.ceil(rem / activity.avg) : 0,
    bestCaseRuns: rem > 0 ? Math.ceil(rem / activity.max) : 0,
    worstCaseRuns: rem > 0 ? Math.ceil(rem / activity.min) : 0,
  }));
}
