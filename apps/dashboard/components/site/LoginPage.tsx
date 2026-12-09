// The member dashboard's sign-in page.
import Link from "next/link";
import styles from "@/app/login.module.css";

const PROBLEMS: Record<string, string> = {
  member: "You're signed in to Discord, but this account doesn't have a member or alliance role on our server. Join the server or ask an officer to check your roles, then try again.",
  service: "The dashboard is still starting up. Wait a minute, then sign in again.",
};

export default function LoginPage({ christmas, signedIn, problem, siteUrl, wikiUrl }: { christmas: boolean; signedIn: boolean; problem: string; siteUrl: string; wikiUrl: string }) {
  return (
    <main className={styles.deck} data-christmas={christmas || undefined}>
      <div className={styles.backdrop} />
      {christmas && <div className={styles.snowLayer} aria-hidden="true" />}
      <header className={styles.header}>
        <a href={siteUrl} aria-label="Band of Misfits">
          <img src={christmas ? "/branding/christmas/crest-small.webp" : "/branding/defaults/crest-small.webp"} alt="" />
          <span className={styles.brandText}>
            <strong>Band of Misfits</strong>
          </span>
        </a>
      </header>
      <section className={styles.content}>
        <div className={styles.card}>
          <h1>{christmas ? "Merry Christmas, Misfits." : "Welcome aboard, Misfits."}</h1>
          <p>Sign up for port battles, plan the fight and keep your captain profile current.</p>
          {problem && (
            <p className={styles.problem} role="alert">
              {PROBLEMS[problem] ?? "Discord sign-in didn't finish. Try again, and approve the request when Discord asks."}
            </p>
          )}
          {signedIn && !problem ? (
            <Link className={styles.signIn} href="/dashboard">
              Open dashboard
            </Link>
          ) : (
            <a className={styles.signIn} href="/api/auth/discord/start">
              <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M20 2a19 19 0 0 0-5-2l-.6 1.3a18 18 0 0 0-4.8 0L9 0a19 19 0 0 0-5 2C1 7 0 12 1 17a20 20 0 0 0 6 3l1-2-2-1 1-.5a16 16 0 0 0 10 0l1 .5-2 1 1 2a20 20 0 0 0 6-3c1-5 0-10-3-15ZM8 13c-1 0-2-1-2-2s1-2 2-2 2 1 2 2-1 2-2 2Zm8 0c-1 0-2-1-2-2s1-2 2-2 2 1 2 2-1 2-2 2Z"
                />
              </svg>
              Continue with Discord
            </a>
          )}
          <a className={styles.wikiLink} href={wikiUrl}>
            Open the WoSB Wiki
          </a>
        </div>
      </section>
      <footer className={styles.footer}>© Band of Misfits</footer>
    </main>
  );
}
