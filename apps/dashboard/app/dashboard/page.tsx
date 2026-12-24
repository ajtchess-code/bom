import CommandHome from "@/components/CommandHome";
import { internalFetch } from "@/lib/api";
import Link from "next/link";
import CommandIcon, { type IconName } from "@/components/CommandIcon";
import { seasonFor } from "@bom/shared";
import VoicePresenceCard from "@/components/VoicePresenceCard";

// Jobs that live inside a page, so the sidebar alone doesn't lead to them.
const TASKS: [string, IconName, string, string][] = [
  ["/dashboard/members?view=profile", "ship", "Update my ships", "Captain name, owned ships and timezone"],
  ["/dashboard/guild-ledger?new=donation", "database", "Record a donation", "Fort and treasury donations"],
  ["/dashboard/members/leave", "history", "Request leave", "Tell officers when you'll be away"],
  ["/dashboard/customization", "palette", "Get a custom role", "Your own Discord role"],
  ["/dashboard/emojis", "smile", "Add an emoji", "Send it to officers for approval"],
  ["/dashboard/stickers", "image", "Add a sticker", "Send it to officers for approval"],
  ["/dashboard/soundboard", "sound", "Add a sound", "Send it to officers for approval"],
  ["/dashboard/feedback?new=suggestion", "feedback", "Suggest an improvement", "Ideas for the server, bot or dashboard"],
];

// Home answers one question first: "what needs me right now?"
// Everything else (shortcuts, music, voice) sits below it.
export default async function DashboardHome() {
  const [musicR, experienceR, meR, widgetR, santaR] = await Promise.all([
    internalFetch("/v1/music/summary"),
    internalFetch("/v1/feedback/experience"),
    internalFetch("/v1/platform/me"),
    internalFetch("/v1/platform/discord-widget"),
    internalFetch("/v1/secret-santa/current"),
  ]);
  const music: any = musicR.ok ? await musicR.json() : { unavailable: true };
  const experience: any = experienceR.ok
    ? await experienceR.json()
    : { favorites: [], recents: [], notifications: [], unread: 0 };
  const me: any = meR.ok ? await meR.json() : null;
  const widget: any = widgetR.ok ? await widgetR.json() : { enabled: false, members: [], voiceChannels: [] };
  const santa: any = santaR.ok ? await santaR.json() : null;

  const christmas = seasonFor(new Date(), process.env.BOM_SEASON) === "christmas";
  const name = me?.displayName ?? "Captain";
  const unread = (experience.notifications ?? []).filter((n: any) => !n.read).slice(0, 4);
  const favorites = (experience.favorites ?? []).filter((x: any) => x.href && x.href !== "/dashboard");
  const recents = (experience.recents ?? []).filter(
    (x: any) => x.href && x.href !== "/dashboard" && !favorites.some((f: any) => f.href === x.href),
  );
  const shortcuts = [...favorites, ...recents].slice(0, 8);
  const track = music.activeRoom?.state?.track;

  return (
    <div className="homeNow">
      <header className="homeNowHeader">
        <div>
          <h1>
            {christmas ? "Merry Christmas," : "Welcome aboard,"} <span className="goldPulseText">{name}</span>
          </h1>
          <p>{me?.rank && me.rank !== "Guest" ? `${me.rank} · ` : ""}Here's what needs you today.</p>
        </div>
        <div className="uiRow">
          {christmas && (
            <Link className="primaryAction" href="/dashboard/secret-santa">
              <CommandIcon name="gift" size={16} /> Secret Santa
            </Link>
          )}
          <Link className="secondaryAction" href="/dashboard/feedback?new=bug">
            <CommandIcon name="feedback" size={17} /> Report an issue
          </Link>
        </div>
      </header>

      {santa?.event && (
        <article className="homeCard xmasSpotlight">
          <div className="xmasSpotlightBody">
            <img
              className="xmasSpotlightAvatar"
              src="/branding/christmas/jolly-misfit-avatar.webp"
              alt="Jolly Misfit"
              width={54}
              height={54}
            />
            <div>
              <span className="eyebrow">SECRET SANTA · {String(santa.event.status).replace("_", " ")}</span>
              <h2>{santa.event.title}</h2>
              <p className="homeQuiet">
                {santa.match
                  ? `You're matched with ${santa.match.displayName}! View their wishlist and mark your gift sent.`
                  : santa.participant
                    ? `You're signed up with ${santa.event.participantCount} Misfits. You can update your wishlist any time.`
                    : santa.eligible
                      ? `${santa.event.participantCount} Misfits have joined. Add your wishlist before signups close!`
                      : `${santa.event.participantCount} Misfits signed up — open Secret Santa for details and required roles.`}
              </p>
            </div>
            <Link className="primaryAction" href="/dashboard/secret-santa">
              {santa.match ? "View My Match" : santa.participant ? "Edit Wishlist" : "Open Secret Santa"} →
            </Link>
          </div>
        </article>
      )}

      <CommandHome />

      {unread.length > 0 && (
        <article className="homeCard">
          <header>
            <h2>Unread notifications</h2>
            <span className="uiMuted">{experience.unread} unread</span>
          </header>
          <ul className="homeList">
            {unread.map((n: any) => (
              <li key={n.key}>
                <Link href={n.href ?? "/dashboard"}>
                  <b>{n.title ?? n.label ?? "Notification"}</b>
                  <small>{n.body ?? n.detail ?? ""}</small>
                </Link>
              </li>
            ))}
          </ul>
        </article>
      )}

      <article className="homeCard">
        <header>
          <h2>Get something done</h2>
        </header>
        <nav className="homeTasks" aria-label="Common tasks">
          {TASKS.map(([href, icon, label, detail]) => (
            <Link key={href} href={href}>
              <CommandIcon name={icon} size={18} />
              <span>
                <b>{label}</b>
                <small>{detail}</small>
              </span>
            </Link>
          ))}
        </nav>
      </article>

      <article className="homeCard">
        <header>
          <h2>{favorites.length ? "Your shortcuts" : "Jump back in"}</h2>
        </header>
        {shortcuts.length ? (
          <nav className="homeShortcuts" aria-label="Shortcuts">
            {shortcuts.map((x: any) => (
              <Link key={`${x.kind}-${x.item_key}`} href={x.href}>
                {x.label}
                <CommandIcon name="arrow" size={13} />
              </Link>
            ))}
          </nav>
        ) : (
          <p className="homeQuiet">Pages you use, and pages you star, will show up here.</p>
        )}
      </article>

      <section className="homeSecondary">
        <article className="homeCard">
          <header>
            <h2>{track ? "Playing now" : "Music"}</h2>
            <Link href="/dashboard/music">Open music</Link>
          </header>
          {track ? (
            <div className="homeNowPlaying">
              <span>
                {track.artworkUrl ? (
                  <img src={track.artworkUrl} alt="" />
                ) : (
                  <CommandIcon name="music" size={28} />
                )}
              </span>
              <div>
                <b>{track.title}</b>
                <small>{track.author}</small>
              </div>
            </div>
          ) : (
            <p className="homeQuiet">
              {music.unavailable ? "Music is temporarily unavailable." : "Nothing is playing right now."}
            </p>
          )}
        </article>
        <VoicePresenceCard initial={widget} />
      </section>
    </div>
  );
}
