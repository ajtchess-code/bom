// bandofmisfits.org: the guild's public page.
import CoastScene from "./CoastScene";
import ClashDivision, { type ClashData } from "./ClashDivision";
import RobRunDivision from "./RobRunDivision";
import type { DivisionArt } from "@/lib/siteArt";
import styles from "./GuildSite.module.css";

type Props = { christmas: boolean; discordUrl: string; memberUrl: string; wikiUrl: string; prepUrl: string; clash: ClashData | null; art: DivisionArt };

export default function GuildSite({ christmas, discordUrl, memberUrl, wikiUrl, prepUrl, clash, art }: Props) {
  return (
    <div className={styles.site}>
      <header className={styles.bar}>
        <a className={styles.brand} href="#top" aria-label="Band of Misfits, top of page">
          <img src={christmas ? "/branding/christmas/crest-small.webp" : "/branding/defaults/crest-small.webp"} alt="" width={44} height={44} />
          <span>Band of Misfits</span>
        </a>
        <nav aria-label="Page">
          <a href="#sea">World of Sea Battle</a>
          <a href="#clash">Clash of Clans</a>
          <a href="#rob-run">Rob Run</a>
          <a href={wikiUrl}>Wiki</a>
        </nav>
        <a className={styles.member} href={memberUrl}>Member login</a>
      </header>

      <section className={styles.hero} id="top">
        <CoastScene className={styles.coast} snow={christmas} label="A night coastline: a pirate flagship at sea, a walled village on the headland, and a getaway car leaving the city" />
        {christmas && <div className={styles.snow} aria-hidden="true" />}
        <div className={styles.heroText}>
          <h1>Band of Misfits</h1>
          <p>One crew, three games. We fight port battles in World of Sea Battle, go to war in Clash of Clans and pull jobs in Rob Run.</p>
          <div className={styles.actions}>
            <a className={styles.primary} href={discordUrl || "#join"}>{discordUrl ? "Join our Discord" : "How to join"}</a>
            <a className={styles.secondary} href="#sea">See what we play</a>
          </div>
        </div>
      </section>

      <main>
        <section className={styles.sea} id="sea">
          <div className={styles.seaArt} role="img" aria-label="Warships attacking a harbor fortress at sunset" />
          <div className={styles.seaText}>
            <h2>World of Sea Battle</h2>
            <p className={styles.lead}>This is our main game, and the fleet is the heart of the guild.</p>
            <dl>
              <div><dt>Port battles</dt><dd>Sign up for a battle, bring a ship you own and get a place in the line. Officers set the roster before we sail.</dd></div>
              <div><dt>Real preparation</dt><dd>We plan on the actual port maps, share tested builds and go over the recording afterwards.</dd></div>
              <div><dt>An alliance behind us</dt><dd>Allied guilds schedule and fight alongside us from the same battle board.</dd></div>
            </dl>
            <div className={styles.actions}>
              <a className={styles.dark} href={wikiUrl}>Read the WoSB Wiki</a>
              <a className={styles.darkLine} href={prepUrl}>Try the battle planner</a>
            </div>
          </div>
        </section>

        <ClashDivision data={clash} art={{ banner: art.clashBanner, bannerTall: art.clashBannerTall, backdrop: art.clashBackdrop }} />
        <RobRunDivision art={{ banner: art.robRunBanner, bannerTall: art.robRunBannerTall, crew: art.robRunCrew }} discordUrl={discordUrl} />

        <section className={styles.join} id="join">
          <img src={christmas ? "/branding/christmas/crest.webp" : "/branding/defaults/crest.webp"} alt="Band of Misfits crest" width={300} height={300} loading="lazy" />
          <div>
            <h2>Come aboard</h2>
            <ol>
              <li><b>Join the Discord.</b> All three divisions share one server.{discordUrl ? "" : " Any member can send you an invite."}</li>
              <li><b>Send an application.</b> Type /apply in the server and answer a few questions.</li>
              <li><b>Meet an officer.</b> They'll get you into the right division and answer your questions.</li>
            </ol>
            {discordUrl && (
              <div className={styles.actions}>
                <a className={styles.primary} href={discordUrl}>Join our Discord</a>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>© Band of Misfits</p>
        <nav aria-label="Footer"><a href={wikiUrl}>WoSB Wiki</a><a href={prepUrl}>Battle planner</a><a href={memberUrl}>Member login</a></nav>
        <small>
          An independent player guild. Not affiliated with or endorsed by the makers of World of Sea Battle, Clash of Clans or Rob Run. This material is unofficial and
          is not endorsed by Supercell. For more information see <a href="https://www.supercell.com/fan-content-policy">Supercell's Fan Content Policy</a>.
        </small>
      </footer>
    </div>
  );
}
