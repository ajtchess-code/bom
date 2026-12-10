// Artwork for the guild site lives in public/branding/site. A piece shows as soon as its file is added there;
// until then the section draws a labelled placeholder describing what belongs there.
// Full generation prompts for every piece: public/branding/site/ARTWORK.md
import { existsSync } from "node:fs";
import path from "node:path";

const EXTENSIONS = ["webp", "png", "jpg", "jpeg"];
const ROOTS = [path.join(process.cwd(), "public"), path.join(process.cwd(), "apps", "dashboard", "public")];

/** Every piece of division artwork the site expects. Keep in step with ARTWORK.md. */
export const ARTWORK = {
  clashBanner: {
    file: "clash-banner",
    size: "1536×1024, landscape",
    describe: "Clash of Clans style 3D cartoon key art: an original pirate crew on a red-and-cream striped galleon firing on a rival ship. Keep the left third calm for text.",
  },
  clashBannerTall: {
    file: "clash-banner-tall",
    size: "1024×1536, portrait",
    describe: "Phone version of the Clash banner: the bearded captain on the bow, cannon fire and a rival ship below. Top 20% open sky for text.",
  },
  clashBackdrop: {
    file: "clash-backdrop",
    size: "1536×1024, landscape",
    describe: "Soft, faded Clash-style pirate harbor at golden hour, no characters. Sits behind the clan name and stats.",
  },
  robRunBanner: {
    file: "robrun-banner",
    size: "1536×1024, landscape",
    describe: "Rob Run style gritty painted concept art: a speedboat with a skull flag escaping a neon-lit desert-coast marina at dusk, police lights behind. Keep the right third calm.",
  },
  robRunBannerTall: {
    file: "robrun-banner-tall",
    size: "1024×1536, portrait",
    describe: "Phone version of the Rob Run banner: a lone figure on a pier with a loot bag, the getaway boat waiting. Top 20% open sky for text.",
  },
  robRunCrew: {
    file: "robrun-crew",
    size: "1536×1024, transparent PNG",
    describe: "Rob Run style character lineup: five original pirate-themed heist crew members, waist up, on a transparent background.",
  },
} as const;
export type ArtKey = keyof typeof ARTWORK;

/** The public URL for /branding/site/<name>.<ext>, or null while the file hasn't been added. */
export function siteArt(name: string): string | null {
  for (const ext of EXTENSIONS) {
    const rel = `/branding/site/${name}.${ext}`;
    if (ROOTS.some((root) => existsSync(path.join(root, rel)))) return rel;
  }
  return null;
}

export function divisionArt() {
  return Object.fromEntries((Object.keys(ARTWORK) as ArtKey[]).map((k) => [k, siteArt(ARTWORK[k].file)])) as Record<ArtKey, string | null>;
}
export type DivisionArt = ReturnType<typeof divisionArt>;
