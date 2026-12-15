import { guildReference, portBattleSignupGuildTags, resolveCatalogueGuild } from './guildCatalogue.js';
import { normalizeDiplomacy, type Diplomacy } from './diplomacy.js';

export const MIN_ALLIED_INFLUENCE_MEMBERS = 2;

const TAG_PREFIX = /^\s*[\[(【]\s*([A-Za-z0-9]{2,6})\s*[\])】]\s*/;

export function normalizeGuildTag(value: unknown): string {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[\[\]()【】\s]+/g, '')
    .toUpperCase();
  if (!cleaned) return '';
  const alnum = cleaned.replace(/[^A-Z0-9]/g, '');
  // Preserve Unicode/symbol tags (e.g. "海神殿", "!@%", "ДДТ") when ASCII alphanumeric stripping empties them.
  return alnum || cleaned;
}

/** Resolve the guild tag a signup flies for: [TAG] in display name first, else signup.guild_tag, else BOM for Discord members. */
export function signupGuildTagOf(signup: { guild_tag?: unknown; user_id?: unknown; display_name?: unknown }): string {
  const named = String(signup?.display_name ?? '').match(TAG_PREFIX)?.[1];
  if (named) return normalizeGuildTag(named);
  const rawTag = normalizeGuildTag(signup?.guild_tag);
  if (rawTag && rawTag !== 'ALLY') return rawTag;
  if (rawTag === 'ALLY') return 'ALLY';
  return signup?.user_id ? 'BOM' : 'GUEST';
}

/** Resolve which friendly guild owns the port battle (e.g. BOM, FAT, DED). */
export function battleOwnerGuildTag(
  battle: { signup_guild?: unknown; attacker?: unknown; defender?: unknown },
  guilds: any[] = [],
): string {
  const explicit = normalizeGuildTag(battle?.signup_guild);
  if (explicit && explicit !== 'ALLY') return explicit;
  const friendlySet = new Set(portBattleSignupGuildTags(guilds).map(normalizeGuildTag));
  for (const field of [battle?.attacker, battle?.defender]) {
    const raw = String(field ?? '').trim();
    if (!raw) continue;
    const resolved = resolveCatalogueGuild(guilds, raw);
    const t = normalizeGuildTag(resolved?.tag ?? raw);
    if (t && friendlySet.has(t)) return t;
  }
  return 'BOM';
}

function resolveGuildTag(refOrTag: unknown, guilds: any[]): string {
  const raw = String(refOrTag ?? '').trim();
  if (!raw) return '';
  const resolved = resolveCatalogueGuild(guilds, raw);
  return normalizeGuildTag(resolved?.tag ?? raw);
}

/**
 * Determine all allied guild tags for the selected battle's owner guild, excluding the owner guild itself
 * and the enemy guild in this battle. Reads live Diplomacy memberships & ALLIED relations first, with a
 * fallback to the guild catalogue's allied list when BOM owns the battle and Diplomacy has no entries yet.
 */
export function alliedGuildsForBattle(
  battle: { signup_guild?: unknown; attacker?: unknown; defender?: unknown },
  diplomacyInput: Diplomacy | null | undefined,
  guilds: any[] = [],
): string[] {
  const ownerTag = battleOwnerGuildTag(battle, guilds);
  const attackerTag = resolveGuildTag(battle?.attacker, guilds);
  const defenderTag = resolveGuildTag(battle?.defender, guilds);
  const enemyTag = attackerTag && attackerTag !== ownerTag ? attackerTag : defenderTag && defenderTag !== ownerTag ? defenderTag : '';

  const diplomacy = normalizeDiplomacy(diplomacyInput);
  const ownerGuild = resolveCatalogueGuild(guilds, ownerTag);
  const ownerRef = ownerGuild ? guildReference(ownerGuild) : ownerTag;
  const matchesOwner = (ref: string) => {
    const t = resolveGuildTag(ref, guilds);
    return t === ownerTag || (ownerRef && ref.toLowerCase() === ownerRef.toLowerCase());
  };

  const alliesByTag = new Map<string, string>();
  const addRef = (ref: string) => {
    const t = resolveGuildTag(ref, guilds);
    if (!t || t === ownerTag || t === enemyTag || t === 'YIP') return;
    const canonical = resolveCatalogueGuild(guilds, ref)?.tag ?? t;
    alliesByTag.set(t, String(canonical).trim().toUpperCase());
  };

  const ownerAlliances = new Set<string>();
  for (const m of diplomacy.memberships) {
    if (matchesOwner(m.guildTag)) ownerAlliances.add(m.allianceId);
  }
  for (const m of diplomacy.memberships) {
    if (ownerAlliances.has(m.allianceId)) addRef(m.guildTag);
  }

  const isOwnerEndpoint = (ep: string) => {
    if (ep.startsWith('guild:')) return matchesOwner(ep.slice(6));
    if (ep.startsWith('alliance:')) return ownerAlliances.has(ep.slice(9));
    return false;
  };
  const addEndpoint = (ep: string) => {
    if (ep.startsWith('guild:')) addRef(ep.slice(6));
    else if (ep.startsWith('alliance:')) {
      const aid = ep.slice(9);
      for (const m of diplomacy.memberships) {
        if (m.allianceId === aid) addRef(m.guildTag);
      }
    }
  };

  for (const r of diplomacy.relations) {
    if (r.status !== 'ALLIED') continue;
    if (isOwnerEndpoint(r.from)) addEndpoint(r.to);
    else if (isOwnerEndpoint(r.to)) addEndpoint(r.from);
  }

  const fallbackAllianceTags = portBattleSignupGuildTags(guilds);
  const ownerInFallbackAlliance = fallbackAllianceTags.some((tag) => normalizeGuildTag(tag) === ownerTag);
  if (alliesByTag.size === 0 && (ownerTag === 'BOM' || ownerInFallbackAlliance)) {
    for (const tag of fallbackAllianceTags) {
      const t = normalizeGuildTag(tag);
      if (t && t !== ownerTag && t !== enemyTag && t !== 'YIP') {
        alliesByTag.set(t, tag.trim().toUpperCase());
      }
    }
  }

  return [...alliesByTag.values()].sort((a, b) => {
    const ka = normalizeGuildTag(a);
    const kb = normalizeGuildTag(b);
    if (ka === 'BOM') return -1;
    if (kb === 'BOM') return 1;
    return a.localeCompare(b);
  });
}

export type AlliedInfluenceEntry = {
  tag: string;
  inFleet: number;
  signedUp: number;
  minRequired: number;
  qualified: boolean;
};

export type AlliedInfluenceSummary = {
  ownerTag: string;
  minRequired: number;
  allies: AlliedInfluenceEntry[];
};

const NON_ATTENDING = new Set(['DECLINED', 'WITHDRAWN', 'CANNOT_ATTEND', 'ABSENT']);

/**
 * Count confirmed/pending-fleet and signed-up members per allied guild for the given battle.
 * Each allied guild needs at least `minRequired` (default 2) members in the battle fleet to gain influence.
 */
export function computeAlliedInfluence(
  battle: { signup_guild?: unknown; attacker?: unknown; defender?: unknown },
  signups: any[],
  diplomacyInput: Diplomacy | null | undefined,
  guilds: any[] = [],
  minRequired = MIN_ALLIED_INFLUENCE_MEMBERS,
): AlliedInfluenceSummary {
  const ownerTag = battleOwnerGuildTag(battle, guilds);
  const allyTags = alliedGuildsForBattle(battle, diplomacyInput, guilds);
  const fleetCounts = new Map<string, number>();
  const signupCounts = new Map<string, number>();

  for (const s of signups ?? []) {
    const g = signupGuildTagOf(s);
    if (!g || g === 'GUEST' || g === 'ALLY') continue;
    const status = String(s?.signup_status ?? 'ATTENDING').toUpperCase();
    const inFleet = !NON_ATTENDING.has(status) && Boolean(s?.confirmed_ship || s?.fleet_pending);
    if (inFleet) fleetCounts.set(g, (fleetCounts.get(g) ?? 0) + 1);
    if (inFleet || !NON_ATTENDING.has(status)) {
      signupCounts.set(g, (signupCounts.get(g) ?? 0) + 1);
    }
  }

  const allies = allyTags.map((tag) => {
    const k = normalizeGuildTag(tag);
    const inFleet = fleetCounts.get(k) ?? 0;
    const signedUp = signupCounts.get(k) ?? 0;
    return {
      tag,
      inFleet,
      signedUp,
      minRequired,
      qualified: inFleet >= minRequired,
    };
  });

  return { ownerTag, minRequired, allies };
}
