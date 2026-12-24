// Single source of truth for dashboard navigation.
// The sidebar shows one entry per section; a section's tabs render as a tab bar
// at the top of every page in that section. Links a viewer cannot use are hidden.

import type { IconName } from "@/components/CommandIcon";

export type Feature = "portBattles" | "wiki" | "recruitment" | "music" | "membership";
export type Requirement = "admin" | "pbManager" | "allianceLeader" | "recruiter";

export type NavTab = {
  href: string;
  label: string;
  exact?: boolean;
  feature?: Feature;
  requires?: Requirement;
  /** Extra path prefixes that belong to this tab (e.g. legacy aliases). */
  match?: string[];
};

export type NavGroup = "" | "Battle" | "World" | "Guild" | "Alliance" | "Officer" | "Customization" | "Other" | "Run the server";

export type NavSection = {
  key: string;
  label: string;
  icon: IconName;
  /** Sidebar heading this entry sits under. */
  group: NavGroup;
  tabs: NavTab[];
  requires?: Requirement;
  /** Shown only while Secret Santa runs: late November to early January. */
  season?: "christmas";
};

// Grouped by what someone is doing. An entry has tabs only when its pages are steps of the same job.
export const NAV_SECTIONS: NavSection[] = [
  { key: "home", label: "Home", icon: "home", group: "", tabs: [{ href: "/dashboard", label: "Home", exact: true }] },
  { key: "music", label: "Music", icon: "music", group: "", tabs: [{ href: "/dashboard/music", label: "Music", feature: "music" }] },
  {
    key: "secretSanta",
    label: "Secret Santa",
    icon: "gift",
    group: "",
    season: "christmas",
    tabs: [{ href: "/dashboard/secret-santa", label: "Secret Santa" }],
  },
  {
    key: "winterEvent",
    label: "Winter Event",
    icon: "snowflake",
    group: "",
    tabs: [{ href: "/dashboard/winter-event", label: "Winter Event" }],
  },
  {
    key: "battles",
    label: "Port Battles",
    icon: "battle",
    group: "Battle",
    tabs: [
      { href: "/dashboard/port-battles", label: "Signups & Roster", feature: "portBattles", match: ["/dashboard/port-dossier"] },
      { href: "/dashboard/port-battles/timers", label: "Port Timers", feature: "portBattles" },
    ],
  },
  {
    key: "planning",
    label: "Strategy Hub",
    icon: "activity",
    group: "Battle",
    tabs: [
      { href: "/dashboard/battle-prep", label: "Battle Prep", feature: "portBattles", match: ["/dashboard/prep-review"] },
      { href: "/dashboard/battle-review", label: "VOD Review", feature: "portBattles" },
      { href: "/dashboard/after-action-reports", label: "After Action Reports", feature: "portBattles" },
    ],
  },
  { key: "wiki", label: "WoSB Wiki", icon: "book", group: "World", tabs: [{ href: "/dashboard/wiki", label: "WoSB Wiki", feature: "wiki", match: ["/dashboard/ships"] }] },
  { key: "builds", label: "Build Library", icon: "ship", group: "World", tabs: [{ href: "/dashboard/ship-builder", label: "Build Library" }] },
  { key: "rankings", label: "Rankings", icon: "star", group: "World", tabs: [{ href: "/dashboard/rankings", label: "Rankings" }] },
  { key: "courier", label: "Courier", icon: "parcel", group: "World", tabs: [{ href: "/dashboard/courier", label: "Courier" }] },
  { key: "map", label: "World Map", icon: "map", group: "World", tabs: [{ href: "/dashboard/map", label: "World Map" }] },
  { key: "members", label: "Members", icon: "users", group: "Guild", tabs: [{ href: "/dashboard/members", label: "Members", exact: true, feature: "membership" }] },
  { key: "leave", label: "Leave of Absence", icon: "history", group: "Guild", tabs: [{ href: "/dashboard/members/leave", label: "Leave of Absence", feature: "membership" }] },
  { key: "ledger", label: "Guild Ledger", icon: "database", group: "Guild", tabs: [{ href: "/dashboard/guild-ledger", label: "Guild Ledger" }] },
  { key: "allianceRoster", label: "Alliance Roster", icon: "users", group: "Alliance", tabs: [{ href: "/dashboard/alliance/roster", label: "Alliance Roster", feature: "membership" }] },
  { key: "alliances", label: "Guilds & Alliances", icon: "shield", group: "Alliance", tabs: [{ href: "/dashboard/diplomacy", label: "Guilds & Alliances" }] },
  { key: "allianceSelf", label: "Alliance Self-Service", icon: "admin", group: "Alliance", requires: "allianceLeader", tabs: [{ href: "/dashboard/alliance", label: "Alliance Self-Service", exact: true }] },
  { key: "recruitment", label: "Recruitment", icon: "queue", group: "Officer", requires: "recruiter", tabs: [{ href: "/dashboard/recruitment", label: "Recruitment", feature: "recruitment" }] },
  { key: "customization", label: "Custom Role", icon: "palette", group: "Customization", tabs: [{ href: "/dashboard/customization", label: "Custom Role", feature: "membership" }] },
  { key: "stickers", label: "Stickers", icon: "image", group: "Customization", tabs: [{ href: "/dashboard/stickers", label: "Stickers", feature: "membership" }] },
  { key: "emojis", label: "Emojis", icon: "smile", group: "Customization", tabs: [{ href: "/dashboard/emojis", label: "Emojis", feature: "membership" }] },
  { key: "soundboard", label: "Soundboard", icon: "sound", group: "Customization", tabs: [{ href: "/dashboard/soundboard", label: "Soundboard", feature: "membership" }] },
  { key: "misfit", label: "Misfit Apps", icon: "radio", group: "Other", tabs: [{ href: "/dashboard/misfit", label: "Companion" }, { href: "/dashboard/replay", label: "Replay" }] },
  { key: "casino", label: "Casino", icon: "star", group: "Other", tabs: [{ href: "/dashboard/casino", label: "Casino" }] },
  { key: "feedback", label: "Feedback", icon: "feedback", group: "Run the server", tabs: [{ href: "/dashboard/feedback", label: "Feedback" }] },
  {
    key: "admin",
    label: "Admin",
    icon: "admin",
    group: "Run the server",
    requires: "admin",
    // Admin has its own section list (AdminNavigation), so no tab bar here.
    tabs: [{ href: "/dashboard/admin", label: "Admin" }],
  },
];

export type Viewer = {
  admin: boolean;
  pbManager: boolean;
  allianceLeader?: boolean;
  recruiter?: boolean;
  featureFlags: Record<string, boolean | undefined>;
  season: "christmas" | null;
};

const allowed = (requires: Requirement | undefined, v: Viewer) =>
  !requires || (requires === "admin" ? v.admin : requires === "allianceLeader" ? Boolean(v.allianceLeader) : requires === "recruiter" ? Boolean(v.recruiter) : v.pbManager || v.admin);

export function tabMatches(tab: NavTab, pathname: string) {
  const prefixes = [tab.href, ...(tab.match ?? [])];
  return prefixes.some((p) =>
    tab.exact && p === tab.href ? pathname === p : pathname === p || pathname.startsWith(p + "/"),
  );
}

/** Sections and tabs this viewer can actually use. */
export function visibleSections(v: Viewer): NavSection[] {
  return NAV_SECTIONS.filter((s) => allowed(s.requires, v) && (!s.season || s.season === v.season))
    .map((s) => ({
      ...s,
      tabs: s.tabs.filter(
        (t) => allowed(t.requires, v) && (!t.feature || v.featureFlags[t.feature] !== false),
      ),
    }))
    .filter((s) => s.tabs.length > 0);
}

/** The section and tab for a path, preferring the most specific match. */
export function locate(sections: NavSection[], pathname: string) {
  let best: { section: NavSection; tab: NavTab; len: number } | null = null;
  for (const section of sections)
    for (const tab of section.tabs)
      if (tabMatches(tab, pathname)) {
        const len = Math.max(
          ...[tab.href, ...(tab.match ?? [])].filter((p) => pathname.startsWith(p)).map((p) => p.length),
        );
        if (!best || len > best.len) best = { section, tab, len };
      }
  return best ? { section: best.section, tab: best.tab } : null;
}

/** Where a sidebar entry should go: the first tab of the section. */
export const sectionHref = (s: NavSection) => s.tabs[0].href;

/** Feature flag that gates a route, used to show the "module disabled" state. */
export function routeFeature(pathname: string): Feature | null {
  for (const s of NAV_SECTIONS)
    for (const t of s.tabs) if (t.feature && tabMatches(t, pathname)) return t.feature;
  if (pathname.startsWith("/dashboard/admin/membership")) return "membership";
  return null;
}
