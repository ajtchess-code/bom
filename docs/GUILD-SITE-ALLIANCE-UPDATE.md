# Guild site, alliance tools, wiki copy and White Girl Music

## Settings to add after installing

| Setting | Why |
|---|---|
| `WOSB_WIKI_TOKEN` | The wiki repository is private. Use a fine-grained GitHub token with read-only **Contents** access to `ajtchess-code/wosbwiki`. `GITHUB_TOKEN` is used if this is blank. |
| `PUBLIC_DISCORD_INVITE` | Turns on the **Join our Discord** buttons on bandofmisfits.org. |
| `PUBLIC_WIKI_REDIRECT` | Must be **empty** for the wiki copy to be served on your domain. If it is set to wosbwiki.org, public wiki pages redirect there. |
| `BOM_SEASON` | Optional. Blank follows the calendar, `christmas` or `off` forces it. |

Migrations 129 and 130 run by themselves on start.

## Allied guilds schedule their own battles

1. In Discord, create a role such as *Alliance PB Scheduler* and give it to allied leaders and officers. They don't need the Alliance role as well.
2. In the dashboard, open **Port Battles → Alliance Battles → Who can schedule**, choose the role and save. `/pb-admin setup` also accepts `alliance_scheduler_role`.
3. Allied guilds are the ones ticked **Ally** in **Admin → Port Battles**.

A scheduler can create battles for any allied guild, and edit, cancel and manage the roster of battles they created. They can't change BOM battles or other people's, or use invitations, templates or attendance history. BOM officers can manage everything. Role changes take up to two minutes to apply.

## The schedule in allied Discords

On the same page, under **Show the schedule in your Discord**, a scheduler or officer pastes a channel webhook URL. The bot posts one message without a notification and then edits that message when battles or signups change (checked every 30 seconds). It posts again only if the message was deleted. Disconnecting removes the message. A guild that stops being an ally loses the message automatically.

Webhook tokens are encrypted with `CREDENTIAL_ENCRYPTION_KEY`, or `INTERNAL_API_TOKEN` if that is blank (32 characters or more). Changing that key means reconnecting the webhooks.

## White Girl Music

The button is on the Discord player, private controls, the music desk and the Music page. It replaces the current song and queue with 100 songs, always opening with *Party in the U.S.A.* and shuffling the rest. DJs can press it any time. Everyone else can when nothing is playing, when every queued song is theirs, or (in Discord) when they're the only listener. Edit the list in `packages/shared/src/musicPresets.ts`.

## Tests

`yarn build`, then `yarn test`.
