// Stands in for a piece of artwork that hasn't been added yet, and says exactly what belongs there.
import { ARTWORK, type ArtKey } from "@/lib/siteArt";
import styles from "./ArtPlaceholder.module.css";

export default function ArtPlaceholder({ piece, also, className, tone = "light" }: { piece: ArtKey; also?: ArtKey[]; className?: string; tone?: "light" | "dark" }) {
  const art = ARTWORK[piece];
  return (
    <div className={`${styles.placeholder} ${tone === "dark" ? styles.dark : ""} ${className ?? ""}`} data-artwork={`${art.file}.png`} data-artwork-size={art.size} data-artwork-description={art.describe}>
      <div className={styles.label}>
        <b>Artwork needed: {art.file}.png</b>
        <span>{art.size}</span>
        <p>{art.describe}</p>
        {also?.map((k) => (
          <p key={k} className={styles.also}>
            Also: {ARTWORK[k].file}.png ({ARTWORK[k].size}). {ARTWORK[k].describe}
          </p>
        ))}
        <small>Add it to apps/dashboard/public/branding/site. Full prompts in ARTWORK.md there.</small>
      </div>
    </div>
  );
}
