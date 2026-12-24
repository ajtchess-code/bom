# Misfit 0.3 • Windows x64 and BOM host update

This is an unsigned development build. Deploy the host update to a staging copy of ajtchess-code/bom before distributing the installer.

## Host update

1. Install the normal workspace dependencies. Keep tools/misfit alongside apps on the deployed host. The optional voice worker uses a separate dependency tree to avoid changing the music voice package.
2. Novonode checks the voice dependencies at startup and runs npm in tools/misfit if the check fails. For manual deployment and tests run these commands from the repository root.

       npm install --prefix tools/misfit --workspaces=false
       node --test tools/misfit/*.test.mjs
       yarn build

   Use a supported Node 24 runtime (24.17+ recommended), the repository's normal Yarn workspace dependencies, Redis 6.2+ with GETDEL, and an OS supported by DAVE. The worker tests a 20 ms silence packet and uses opusscript when the native Opus binding is unavailable. Keep the generated npm lockfile for subsequent installs. If the Opus native module has no prebuilt package for your host, install the node-gyp build prerequisites on the server. Check the build output before restarting the dashboard, controller and workers.
3. Configure the existing service environments. Keep all secrets on the server.

| Service | Settings |
| --- | --- |
| Dashboard | Existing SESSION_SECRET, PUBLIC_DASHBOARD_URL=https://dashboard.bandofmisfits.org, INTERNAL_API_TOKEN, INTERNAL_API_URL, DISCORD_GUILD_ID and REDIS_URL |
| Controller | Existing voice-state cache and guild configuration. Set PB_LANGUAGE_THREADS=1 to enable translated Discord panels independently of voice. |
| Music workers | Same REDIS_URL and DISCORD_GUILD_ID, existing DISCORD_TOKEN and WORKER_ID per worker, and SONIOX_API_KEY. A nonempty key enables Misfit unless MISFIT_ENABLED=0. Omit MISFIT_CHANNEL_IDS for automatic channel detection. Only set it to restrict captioning to a comma-separated list of channel IDs. MISFIT_STREAM_LIMIT defaults to 12 per worker. MISFIT_MODEL defaults to stt-rt-v6. |
| Reverse proxy | Keep the dashboard and API on the same HTTPS host. Forward Host, Origin and Content-Length. Disable caching on /api/misfit. Rate-limit device registration traffic. |

4. Permit View Channel, Connect and Send Messages in enabled voice channels. The music worker must post the disclosure before listening. Grant the controller View Channel, Read Message History, Send Messages, Create Public Threads and Send Messages in Threads on all PB parent channels. Respect locked threads. Test on a small, consenting group before opening more channels. Configure account usage limits with Soniox before enabling voice.
5. Open Misfit Companion under Off duty at /dashboard/misfit. Each person who wants their speech translated must enable voice sharing and save. Each listener selects a language and optionally clicks roles in priority order. An empty list includes all consenting speakers except the listener. A microphone source is identified by Discord user ID. Two people sharing a microphone remain one source. Voice support requires ordinary guild voice channels. Guest, PB-only and alliance-only dashboard accounts are excluded in this build.
6. For rollback set MISFIT_ENABLED=0 and PB_LANGUAGE_THREADS=0, restart services and revert the update branch. Previously posted Discord messages and threads are not automatically deleted. No schema migration is needed.

## Diagnosing missing captions

Use a paired, unpaused desktop in a regular voice channel. In Misfit Companion, start the 30-second voice test and speak a complete sentence. A normal session intentionally excludes your own speech. The test only adds you to your own output without changing sharing settings.

- No workers online or startup failure. Check that workers 1–7 have a token, Redis access and a Soniox key. Check the worker startup log for the selected decoder. If needed rerun the isolated dependency install above and restart the workers.
- No Discord channel detected. Check that the controller sees the same guild and uses the same Redis instance. Leave and rejoin voice.
- No audio yet. Check Discord microphone activity, push-to-talk, server mute and whether the bot is deafened. A bot must join and post its disclosure.
- Voice detected. Decoded audio reached the translation stream. Check the Soniox status, project access and outbound WebSocket connectivity if no text returns. The model check alone does not exercise speech.
- Test caption received. For normal sessions have a second member enable voice sharing and save. Temporarily clear role filters to include every consenting speaker.

## Windows setup

Run MisfitSetup.exe and approve the Windows administrator prompt. The native app is embedded and uses Windows system libraries, with no browser engine, AI model, DLL download or separate desktop runtime. Program Files holds the installed binaries. Setup creates a Start menu entry. Desktop shortcut and game startup apply to the Windows account running setup. If using a different administrator account, configure startup in the player's own session with Ctrl + Alt + F10. Windows controls taskbar pinning. Choose the installer option to reveal the app, then right-click it and select Pin to taskbar, possibly under Show more options.

For the first upgrade from 0.1, download MisfitSetup.exe once from Misfit Companion. Version 0.1 has no update checker. Start Misfit from the Start menu. The dashboard reuses an existing login or asks you to sign in. Allow the browser to open Misfit. A single-use 90-second grant requires the original desktop key. The key is protected by Windows DPAPI for the current user, and the server authorizes one PC per account for 30 days. The app reuses your saved language, speaker priorities and voice choice. Use Disconnect to revoke a device. Browser sign-out alone does not revoke the app.

Right-click the shield in the taskbar notification area for Exit, pause, visibility, dashboard and startup settings. Manual relaunch requests a clean exit from a prior overlay. Game detection leaves an existing overlay in place. The optional watcher remains available for the next game session.

Version 0.3 checks for new releases on successful connection and every six hours during active use. A newer installer is downloaded into memory over HTTPS, checked against the server SHA-256 and offered through Install update in the tray. Clicking it stages a uniquely named installer under LocalAppData and requests normal Windows elevation. Complete setup and reopen Misfit from Start. This preview is unsigned. The checksum detects transfer errors and is not an independent publisher signature.

## Connection checks

Open Misfit Companion and check the live status, which refreshes every eight seconds while visible. Desktop online means recent desktop contact. A voice channel comes from the controller and worker activity comes from short Redis heartbeats. Confirm two different accounts are in the same ordinary channel. The speaker must opt in and save on their own account. A listener cannot test using their own speech. Clear listener role filters for the first test. Use Troubleshoot captions to check the Soniox model list or run a 30-second self-test without changing consent for other listeners. The key check is cached for one minute. It cannot verify streaming access or account quota. Numeric provider errors are shown without logging the secret or speech.

Use windowed or borderless fullscreen. The caption panel passes clicks through and shows up to four speakers. Drag the handle across displays, cycle presets with Move or switch displays with Screen. Lock hides the clickable strip. The tray menu unlocks it, selects a monitor or resets onto the primary display. Windows saves the display name, work-area offset and lock state per user. Long phrases use the most recent 60 characters and may be truncated to fit. It does not inject into the game. Exclusive fullscreen and anti-cheat compatibility are untested.

| Ctrl + Alt plus | Action |
| --- | --- |
| F7 | Pause or resume caption requests. Demand expires after about eight seconds. Voice consent is independent. |
| F8 | Hide or show while staying connected |
| F9 | Open dashboard |
| F10 | Toggle launch with game and optionally select another executable |
| F11 | Cycle bottom, top and middle placement |
| F12 | Exit overlay |

Optional startup uses a Windows Run entry. It starts at next login or when the installed overlay is first opened. A watcher checks process names every five seconds when idle and every fifteen seconds while the game is present. It recognizes WorldOfSeaBattleClient.exe, WorldOfSeaBattle.exe, World of Sea Battle.exe and WoSB.exe in any installation folder. Only the first name was independently confirmed for Steam. The fallback picker stores a name match, never starts the selected executable. Disable startup before uninstalling if another account enabled it. Close the overlay and use Windows Installed apps to uninstall. A restart may be required to remove the uninstaller.

## Architecture and limits

- Desktop uses Win32, GDI, WinHTTP and one network thread. It redraws changed text without a frame loop. HTTPS polling is about 550 ms plus request time during active captions, 2.5 seconds while waiting, and backs off on outages. No player-side audio capture or local inference. The UI was not run on Windows during development.
- The existing controller supplies music:user-voice membership. Workers follow paired listeners through live Discord voice states, including newly created channels. They check membership and permissions before joining. When the last listener moves or leaves, the worker releases the old channel. A worker claims its existing music lease plus a channel lease atomically. Account 8 stays reserved. With stock Lavalink leave MISFIT_NODELINK unset. Each translated channel requires one free worker in addition to any music player. Music stays in the old channel when a listener moves. The old caption session stays while other viewers remain. Destination coverage depends on an available worker or an existing session. All Discord bots are excluded from caption jobs and speech decoding. Music picked up through a human microphone can still be audible. Cost and available bot count limit simultaneous coverage. A channel blocked by permissions or an optional restriction can display the same waiting message as a busy pool.
- The worker decodes separate Discord Opus packets to mono PCM and sends each speaking user and requested language pair to Soniox. It shares that feed across matching listeners, discards superseded guesses and limits simultaneous streams. Saturation may drop lower-priority speech. Speech processing is billable. Review provider handling, usage and retention before launch. No audio files are written by the app. Captions go over transient Redis Pub/Sub. No caption keys, translation files or transcript history are created. Display lines expire after 6.5 seconds. The dashboard drops inactive in-memory frames after about three seconds. Channel teardown clears worker lines and audio streams. This cannot retroactively remove earlier backups, persistent Discord posts or data handled separately by the speech provider. Preferences and consent persist until changed. Review backup policy separately.
- PB threads mirror Discord Components V2 posts, current role forms, pagination, late arrival, standby, signups and withdrawals. Original handlers retain permission and database checks. A language prefix follows buttons, response controls and modals. Thread updates are queued independently of the original post and can trail it under rate limits. Existing originals get translations on the next panel sync. Schedule links point to translated signups when the mapping is available. The vocabulary covers the current standard Discord panels. Free-form officer notes, embedded artwork, arbitrary backend errors, separate DMs and linked dashboard pages are not automatically translated. Verify long panels against Discord limits. Translation expansion can exceed a component limit. Do not assume a thread survives removal or repositioning of its parent.

## Optional shared music and captions

For a trusted [NodeLink server](https://nodelink.js.org/docs/advanced/voice-receive) supporting Discord voice reception, enable playback.voiceReceive.enabled with format set to opus on every configured node. Set MISFIT_NODELINK=1 on both controller and workers and restart them together. The experimental relay receives channel audio, so treat the server as part of the voice processing infrastructure. Only eligible human speakers are decoded by Misfit. Test on staging first. Leave this flag off with standard Lavalink.

A ready caption worker takes priority for new playback in the same channel. An existing music player can accept captions through its own node. If the relay connection fails, the channel temporarily requests a separate Discord receiver. This can cause a caption gap. The pool never moves a playing worker to follow a listener. Redis protects the music room, worker seat and caption channel separately.

## Verification

Run node --test tools/misfit/*.test.mjs and texlua tools/misfit/leases.lua from the repository root. For monitor and button geometry run gcc -fshort-wchar -ffunction-sections -Wl,--gc-sections tools/misfit/windows/placement_test.c -o /tmp/misfit-placement && /tmp/misfit-placement on Linux.

Offline tests exercise language routing, consent, overlapping simulated streams, interleaved socket frames, buffering, TTL filtering, 100-listener routing, mock dashboard pairing and translated Discord controls. A full workspace build, live Redis and Discord, paid provider traffic, actual Windows install and game FPS were not tested.

Before release, pair two users in separate channels, switch one mid-caption, revoke a role and consent, and verify no stale captions cross rooms. Have two captains give opposing orders at once and compare the text, time to first useful caption and final correction against a human listener. Exercise all three translated forms against one test battle and confirm one database change and consistent counts. Compare the same game scene without the app, with startup only and with four active speakers. Record CPU, memory, GPU, average FPS and 1% lows. Sign both executables with an appropriate Windows code-signing certificate for public distribution, embedding the signed client before signing setup.

To rebuild on Linux x86-64, install GNU GCC with Microsoft ABI support, binutils with i386pep, ImageMagick and Python 3. In tools/misfit/windows run python3 build.py then python3 check.py. The build uses only local sources. check.py inspects both PE resource trees, manifests, icons and byte-for-byte payload inclusion.

## Research

[Craig](https://craig.chat/docs/) demonstrates separate Discord speaker tracks. [Teams](https://support.microsoft.com/en-us/teams/meetings/multilingual-speech-recognition-in-microsoft-teams) informed per-listener caption languages. [Discord voice receiver](https://discord.js.org/docs/packages/voice/0.19.0/VoiceReceiver%3AClass) exposes per-user subscriptions. [Discord voice](https://docs.discord.com/developers/topics/voice-connections) describes DAVE. [Soniox](https://docs.soniox.com/api-reference/stt/websocket-api) describes streaming translation. [Microsoft](https://learn.microsoft.com/en-us/windows/apps/design/shell/pin-to-taskbar) describes Windows pinning restrictions. [SteamDB](https://steamdb.info/app/2948190/config/) lists the Steam client executable.

## Dashboard releases

Keep apps/dashboard/downloads/MisfitSetup.exe outside public and ship it with the dashboard. Run the dashboard from apps/dashboard as with the workspace start script. Keep the X-Misfit-Version client header and setup version consistent with lib/misfitRelease.ts. After rebuilding, copy the new setup file there and update apps/dashboard/lib/misfitRelease.ts with its byte count, SHA-256 and version. The member download fails closed if the packaged file differs. The download works independently of the optional voice provider.

## Reaction translation in Discord

Text translation runs in the controller with existing Redis and the Misfit Companion language preference. It is independent of the Windows client, voice consent, music workers and Soniox. It is off by default. Use a dedicated [Azure Translator F0 resource](https://azure.microsoft.com/en-us/pricing/details/translator/) and verify its tier in Azure. The controller cannot determine a key’s actual billing tier. Never supply a paid key.

Configure the controller environment and restart it.

| Variable | Value |
| --- | --- |
| MISFIT_TEXT_CHANNEL_IDS | Comma-separated Discord channel IDs. Only explicitly listed standard guild text channels qualify. Threads, DMs, forums and voice chats are excluded. |
| MISFIT_TEXT_EMOJI | Optional Unicode reaction, defaults to 🌐 |
| MISFIT_TEXT_TIER | F0 to acknowledge free-tier setup |
| MISFIT_AZURE_TRANSLATOR_KEY | Dedicated server-side secret for the free resource |
| MISFIT_AZURE_TRANSLATOR_REGION | Resource region if required by Azure, omit for a global single-service resource |

Enable Message Content Intent. Grant the controller View Channel, Read Message History, Send Messages and Manage Messages in approved channels. Members need permission to add reactions. Tell members that reacting sends the selected message text, including any links, to Microsoft and posts a public reply. Only allow channels appropriate for this disclosure. The bot ignores bot and webhook messages. It does not send attachments, embeds, surrounding messages or member profiles.

Save a language in Misfit Companion and react to a member message. Only the requester's reaction is removed. Replies suppress mentions and previews. Replies longer than Discord's limit are truncated. The controller schedules deletion after ten minutes. Restarts or permission changes can leave replies in Discord. It writes no message text or translations to Redis. It uses a five-second per-user cooldown, thirty-second duplicate suppression per message revision and language, four simultaneous requests and a conservative budget of 30,000 UTF-16 units per UTC minute and 1.8 million per UTC calendar month. Failed attempts also count. Redis resets can reset counters. Azure enforces its own F0 limits. There is no paid fallback.

For staging, react from two accounts with different saved languages, repeat on an older message, then verify the same emoji remains untouched in an unlisted channel.
