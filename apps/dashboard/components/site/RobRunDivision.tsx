// The Rob Run division on bandofmisfits.org: the crew tag and how to ride with us.
import ArtPlaceholder from "./ArtPlaceholder";
import CopyTag from "./CopyTag";
import styles from "./RobRunDivision.module.css";

type Art = { banner: string | null; bannerTall: string | null; crew: string | null };
export const ROB_RUN_TAG = "[BOM]";

export default function RobRunDivision({ art, discordUrl }: { art: Art; discordUrl: string }) {
  return (
    <section className={styles.robrun} id="rob-run" aria-labelledby="robrun-title">
      <div className={styles.banner}>
        {art.banner ? (
          <picture>
            {art.bannerTall && <source media="(max-width: 700px)" srcSet={art.bannerTall} />}
            <img src={art.banner} alt="A getaway speedboat flying a skull flag pulls away from a neon-lit desert marina at dusk" />
          </picture>
        ) : (
          <ArtPlaceholder piece="robRunBanner" also={art.bannerTall ? [] : ["robRunBannerTall"]} className={styles.placeholder} />
        )}
        <div className={styles.slash} aria-hidden="true" />
        <div className={styles.bannerText}>
          <p className={styles.kicker}>Band of Misfits</p>
          <h2 id="robrun-title">Rob Run division</h2>
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.copy}>
          <p className={styles.lead}>Same crew, worse behavior. We pull jobs together, hold territory and come running when the police show up.</p>
          <div className={styles.tagCard}>
            <p>Our crew tag</p>
            <CopyTag value={ROB_RUN_TAG} className={styles.tag} buttonClassName={styles.tagButton} />
            <span>Look for [BOM] in game, and wear it once you're in.</span>
          </div>
          <ol className={styles.steps}>
            <li>Join the Discord. All three divisions share one server.</li>
            <li>Type /apply in the server and mention Rob Run.</li>
            <li>An officer gets you into the crew and your first job.</li>
          </ol>
          {discordUrl && (
            <a className={styles.cta} href={discordUrl}>
              Join the crew on Discord
            </a>
          )}
        </div>
        <div className={styles.crew}>
          {art.crew ? <img src={art.crew} alt="The Misfits' Rob Run crew" loading="lazy" /> : <ArtPlaceholder piece="robRunCrew" tone="dark" className={styles.crewPlaceholder} />}
        </div>
      </div>
    </section>
  );
}
