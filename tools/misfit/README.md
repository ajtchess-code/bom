# Misfit 0.5 • Windows x64 and BOM host update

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
| Music workers | Same REDIS_URL and DISCORD_GUILD_ID, existing DISCORD_TOKEN and WORKER_ID per worker. Omit MISFIT_CHANNEL_IDS for automatic voice detection. MISFIT_STREAM_LIMIT defaults to 12 per worker. Set MISFIT_ENABLED=0 to disable voice. |
| Reverse proxy | Keep the dashboard and API on the same HTTPS host. Forward Host, Origin and Content-Length. Disable caching on /api/misfit. Rate-limit device registration traffic. |

4. Permit View Channel, Connect and Send Messages in enabled voice channels. The music worker must post the disclosure before listening. Grant the controller View Channel, Read Message History, Send Messages, Create Public Threads and Send Messages in Threads on all PB parent channels. Respect locked threads. Inform members before rollout and verify your server’s existing agreement covers live processing. The bot refreshes its disclosure for arrivals and honors stored exclusions.
5. Only human speakers holding Discord role 1585400457042591755 in the listener’s current channel are eligible. The controller needs GuildMembers and GuildVoiceStates. It refreshes a short-lived Redis snapshot on changes and every 1.5 seconds. Workers stop accepting speech when verification expires after four seconds. Listeners can choose Korean, Russian, Spanish or English without the role. The rule applies only to voice. Saved exclusions remain in effect. Use Restore my voice on the channel notice or clear the exclusion in Misfit Companion.
6. For rollback set MISFIT_ENABLED=0 and PB_LANGUAGE_THREADS=0, restart services and revert the update branch. Previously posted Discord messages and threads are not automatically deleted. No schema migration is needed.

## Diagnosing missing captions

The private microphone test requires the designated speaker role. Use a paired, unpaused desktop in a regular voice channel. In Misfit Companion, start the 30-second voice test and speak a complete sentence. A normal session intentionally excludes your own speech. The test only adds you to your own output without changing sharing settings.

- No workers online or startup failure. Check that workers 1–7 have a token, Redis access and the local engine. Check the worker startup log for the selected decoder. If needed rerun the isolated dependency install above and restart the workers.
- No Discord channel detected. Check that the controller sees the same guild and uses the same Redis instance. Leave and rejoin voice.
- No audio yet. Check Discord microphone activity, push-to-talk, server mute and whether the bot is deafened. A bot must join and post its disclosure.
- Voice detected. Wait for a pause or three seconds of speech. Select Check local engine if captions never arrive.
- Test caption received. Have another designated speaker say a full sentence. Check for a saved voice exclusion if they are absent.

## Windows setup

Run MisfitSetup.exe and approve the Windows administrator prompt. The native app is embedded and uses Windows system libraries, with no browser engine, AI model, DLL download or separate desktop runtime. Program Files holds the installed binaries. Setup creates a Start menu entry. Desktop shortcut and game startup apply to the Windows account running setup. If using a different administrator account, configure startup in the player's own session with Ctrl + Alt + F10. Windows controls taskbar pinning. Choose the installer option to reveal the app, then right-click it and select Pin to taskbar, possibly under Show more options.

For the first upgrade from 0.1, download MisfitSetup.exe once from Misfit Companion. Version 0.1 has no update checker. Start Misfit from the Start menu. The dashboard reuses an existing login or asks you to sign in. Allow the browser to open Misfit. A single-use 90-second grant requires the original desktop key. The key is protected by Windows DPAPI for the current user, and the server authorizes one PC per account for 30 days. The app reuses your saved language, speaker priorities and voice choice. Use Disconnect to revoke a device. Browser sign-out alone does not revoke the app.

Right-click the caption box, or the shield in the taskbar notification area, and select **Translate into** to choose English, Spanish, Korean or Russian. Everything Misfit hears is then shown in that language within about a second, without opening the dashboard. **I speak** sets the language of your own microphone. The same menu has Exit, pause, visibility, dashboard and startup settings. The menu needs a paired device, and a tick shows the saved choice. Manual relaunch requests a clean exit from a prior overlay. Game detection leaves an existing overlay in place. The optional watcher remains available for the next game session.

Version 0.5 checks for new releases on successful connection and every six hours during active use. A newer installer is downloaded into memory over HTTPS, checked against the server SHA-256 and offered through Install update in the tray. Clicking it stages a uniquely named installer under LocalAppData and requests normal Windows elevation. Complete setup and reopen Misfit from Start. This preview is unsigned. The checksum detects transfer errors and is not an independent publisher signature.

## Connection checks

The dashboard polls every eight seconds during normal use and every second during a voice test. Check local engine reports startup progress, failed dependency or model loading, insufficient memory or readiness.

Use windowed or borderless fullscreen. Misfit displays only messages. Drag the box anywhere, including across monitors. Hover over an edge or corner for the resize cursor. Right-click the panel or the tray icon to choose 25%, 50%, 75% or 100% opacity. An empty unlocked box stays faintly visible for positioning. Lock in the tray for click-through and a fully invisible idle panel. Unlock or reset on the primary monitor from the tray. Windows remembers the size, opacity, monitor, offset and lock state per user. The dashboard shows connection diagnostics. Exclusive fullscreen and anti-cheat compatibility are untested.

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

- Desktop uses Win32, GDI, WinHTTP and one network thread. It redraws changed text without a frame loop. During active captions the dashboard holds each HTTPS request for up to two seconds and answers as soon as the text changes, so a new caption does not wait for the next poll. A reverse proxy must allow a two-second response. Requests are 2.5 seconds apart while waiting, and back off on outages. No player-side audio capture or local inference. The UI was not run on Windows during development.
- The existing controller supplies music:user-voice membership. Workers follow paired listeners through live Discord voice states, including newly created channels. They check membership and permissions before joining. When the last listener moves or leaves, the worker releases the old channel. A worker claims its existing music lease plus a channel lease atomically. Account 8 stays reserved. With stock Lavalink leave MISFIT_NODELINK unset. Each translated channel requires one free worker in addition to any music player. Music stays in the old channel when a listener moves. The old caption session stays while other viewers remain. Destination coverage depends on an available worker or an existing session. All Discord bots are excluded from caption jobs and speech decoding. Music picked up through a human microphone can still be audible. Cost and available bot count limit simultaneous coverage. A channel blocked by permissions or an optional restriction can display the same waiting message as a busy pool.
- The host decodes Discord Opus separately for each eligible human speaker. It batches up to three seconds of speech, resamples to 16 kHz mono and shares one transcription across simultaneous language requests. All processing is on the bot host. No speech or caption files are created. Display lines expire after 6.5 seconds. Dashboard frames expire after about three seconds and travel via transient Redis Pub/Sub. Discord text replies follow their own deletion schedule.
- PB threads mirror Discord Components V2 posts, current role forms, pagination, late arrival, standby, signups and withdrawals. Original handlers retain permission and database checks. A language prefix follows buttons, response controls and modals. Thread updates are queued independently of the original post and can trail it under rate limits. Existing originals get translations on the next panel sync. Schedule links point to translated signups when the mapping is available. The vocabulary covers the current standard Discord panels. Free-form officer notes, embedded artwork, arbitrary backend errors, separate DMs and linked dashboard pages are not automatically translated. Verify long panels against Discord limits. Translation expansion can exceed a component limit. Do not assume a thread survives removal or repositioning of its parent.

## Optional shared music and captions

For a trusted [NodeLink server](https://nodelink.js.org/docs/advanced/voice-receive) supporting Discord voice reception, enable playback.voiceReceive.enabled with format set to opus on every configured node. Set MISFIT_NODELINK=1 on both controller and workers and restart them together. The experimental relay receives channel audio, so treat the server as part of the voice processing infrastructure. Only eligible human speakers are decoded by Misfit. Test on staging first. Leave this flag off with standard Lavalink.

A ready caption worker takes priority for new playback in the same channel. An existing music player can accept captions through its own node. If the relay connection fails, the channel temporarily requests a separate Discord receiver. This can cause a caption gap. The pool never moves a playing worker to follow a listener. Redis protects the music room, worker seat and caption channel separately.

## Verification

Run node --test tools/misfit/*.test.mjs and texlua tools/misfit/leases.lua from the repository root. For drag, resize, opacity, monitor geometry and the language menu run gcc -fshort-wchar -ffunction-sections -Wl,--gc-sections tools/misfit/windows/placement_test.c -o /tmp/misfit-placement && /tmp/misfit-placement on Linux.

Offline tests exercise language routing, consent, overlapping simulated streams, authenticated loopback requests, buffering, TTL filtering, 100-listener routing, mock dashboard pairing and translated Discord controls. A full workspace build, live Redis and Discord, actual Windows install and game FPS were not tested.

Before release, pair two users in separate channels, switch one mid-caption, revoke a role and consent, and verify no stale captions cross rooms. Have two captains give opposing orders at once and compare the text, time to first useful caption and final correction against a human listener. Exercise all three translated forms against one test battle and confirm one database change and consistent counts. Compare the same game scene without the app, with startup only and with four active speakers. Record CPU, memory, GPU, average FPS and 1% lows. Sign both executables with an appropriate Windows code-signing certificate for public distribution, embedding the signed client before signing setup.

To rebuild on Linux x86-64, install GNU GCC with Microsoft ABI support, binutils with i386pep, ImageMagick and Python 3. In tools/misfit/windows run python3 build.py then python3 check.py. The build uses only local sources. check.py inspects both PE resource trees, manifests, icons and byte-for-byte payload inclusion.

## Research

[Craig](https://craig.chat/docs/) demonstrates separate Discord speaker tracks. [Teams](https://support.microsoft.com/en-us/teams/meetings/multilingual-speech-recognition-in-microsoft-teams) informed per-listener caption languages. [Discord voice receiver](https://discord.js.org/docs/packages/voice/0.19.0/VoiceReceiver%3AClass) exposes per-user subscriptions. [Discord voice](https://docs.discord.com/developers/topics/voice-connections) describes DAVE. [Whisper](https://huggingface.co/Xenova/whisper-base), [Moonshine](https://huggingface.co/onnx-community/moonshine-base-ONNX), OPUS-MT and [M2M100](https://huggingface.co/Xenova/m2m100_418M) provide the local models. [Microsoft](https://learn.microsoft.com/en-us/windows/apps/design/shell/pin-to-taskbar) describes Windows pinning restrictions. [SteamDB](https://steamdb.info/app/2948190/config/) lists the Steam client executable.

## Dashboard releases

Keep apps/dashboard/downloads/MisfitSetup.exe outside public and ship it with the dashboard. Run the dashboard from apps/dashboard as with the workspace start script. Keep the X-Misfit-Version client header and setup version consistent with lib/misfitRelease.ts. After rebuilding, copy the new setup file there and update apps/dashboard/lib/misfitRelease.ts with its byte count, SHA-256 and version. The member download fails closed if the packaged file differs. The download works independently of the local engine.

## Local voice and text engine on Novonode

Deploy this entire update, rebuild and restart through scripts/novonode.mjs. Install the Windows update for the new overlay. No cloud speech key or separate hosting service is needed. The supervisor shares one randomly authenticated service on 127.0.0.1 across workers, controller and dashboard. MISFIT_LOCAL_PORT defaults to 4167. Keep it internal. Text translation defaults on even with voice disabled. Set both MISFIT_ENABLED=0 and MISFIT_TEXT_ENABLED=0 to stop the engine.

First startup needs npm, outbound model downloads from Hugging Face and persistent writable storage. Dependencies go under tools/misfit/local. Quantized speech and translation weights are cached under data/misfit-models. Allow several GiB of disk headroom for installation and caching. The startup guard skips loading when Node reports less than 2 GiB available. This is a precaution, not a measured minimum. Check the container memory limit and CPU usage under representative load. Watch for [misfit-local] ready or [misfit-local] ready-wasm, or select Check local engine in Misfit Companion. A failed startup requires a restart after addressing the cause.

On Node 24 the engine tries native ONNX first. Containers missing the glibc loader (ld-linux-x86-64.so.2) automatically use the WebAssembly runtime bundled with the installed dependencies. No host library change or paid service is required. MISFIT_LOCAL_RUNTIME defaults to auto. Set it to wasm to skip the native probe or native for troubleshooting. Both modes use the same model cache. WebAssembly may be slower. Confirm the engine passes the speech and translation checks, then test real voice latency before a battle.

The engine processes one job at a time. It uses half of the CPU allowance, from one to four threads, and reads the container quota where there is one. Set MISFIT_LOCAL_THREADS to override this. Live speech goes ahead of typed messages, including between the sentences of a long message. It drops queued requests older than 3.5 seconds and refuses new work when five requests are waiting. More concurrent speakers can increase delay or cause missed phrases. Short callouts, names and mixed languages can be misidentified. There is no paid fallback. Validate latency, memory and recognition with real speakers before a port battle.

## Speech recognition

English callouts use [Moonshine Base](https://huggingface.co/onnx-community/moonshine-base-ONNX) (MIT). Its work grows with the length of the phrase, while Whisper always processes a 30-second window. Whisper Base still handles Korean, Russian, Spanish and automatic detection, and takes over if Moonshine is missing, fails or does not finish a phrase. Set MISFIT_ENGLISH_MODEL=whisper to use Whisper for everything.

If loading Whisper Base fails, Misfit retries Tiny. Set MISFIT_WHISPER_MODEL=tiny to favor lower latency, or small to test a larger model.

Speakers need no setup. Someone who reads English is taken to speak English. Someone who reads Korean, Russian or Spanish is recognized in English or that language. **I speak** in the desktop menu, or Language I speak in Misfit Companion, fixes one language or detects all four. Choosing English is quickest.

After 800 ms of audio a phrase is sent once 240 ms pass without speech. That now includes the gap after Discord stops sending packets, which previously waited for the stream to close at 380 ms. At three seconds the worker prefers a recent word break and carries the remaining audio forward.

## Translation

Voice and Apps → Translate share these models, all quantized ONNX:

| Direction | Model |
| --- | --- |
| English → Korean | [Helsinki-NLP opus-mt-tc-big-en-ko](https://huggingface.co/Helsinki-NLP/opus-mt-tc-big-en-ko), [export by teamwon](https://huggingface.co/teamwon/opus-mt-en-ko-onnx) |
| Korean → English, English ↔ Spanish, English ↔ Russian | Helsinki-NLP OPUS-MT, exports by Xenova such as [opus-mt-ko-en](https://huggingface.co/Xenova/opus-mt-ko-en) |
| Korean, Russian and Spanish between each other | Two passes through English |

The English to Korean export is used unmodified under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with its separate Korean vocabulary. Versions are pinned. Loading, inference failures, output in the wrong alphabet and repetition fall back to M2M100, which is downloaded only when needed. The first startup needs about 1 GiB of downloads. With less than 2.5 GiB available after loading speech, the engine uses M2M100 with the Korean model as before. Set MISFIT_TRANSLATION_MODEL=multilingual to use only M2M100, or MISFIT_KOREAN_MODEL=multilingual for that route alone. No message or recording is sent to a model host.

Conversational tone, formality, names and pronouns can vary. Check meaning with bilingual listeners. If the model changes a number, Misfit shows the original sentence with ⚠. For errors, compare the same phrase as a typed message, a same-language voice test and a translated voice test. If only the voice test mishears the words, check the speaker language first. No recordings are needed.

For an optional model check after installing local dependencies, run `node tools/misfit/local/check-korean.mjs` from the repository root on a test host. It uses the model cache and may download the export. The default tests run offline.

## Discord message translation

Apps → Translate defaults on in message-capable channels of the configured guild. Set MISFIT_TEXT_BLOCKED_CHANNEL_IDS to comma-separated channel IDs and restart the host. Empty or unset allows all eligible channels. Blocking a parent also blocks its threads and forum posts. A thread ID blocks just that thread. The previous MISFIT_TEXT_CHANNEL_IDS allowlist is ignored. Set MISFIT_TEXT_ENABLED=0 to disable text translation everywhere.

No DMs, archived or locked threads, webhooks or bot messages. Threads require Send Messages in Threads in place of Send Messages. Users and the bot need View Channel, Read Message History and Send Messages. Enable Use Application Commands for members. After controller command sync, right-click a player message and select Apps → Translate. The command can appear in other channels, where it only returns a private denial. No translation reaction, Manage Messages permission or desktop app is needed.

The first translation follows the language of the member's Discord app. The private reply has a menu to switch language, which is saved for voice captions too. Misfit posts a public reply without pings or link previews. Discord replies are truncated at the message limit. Deletion is attempted after ten minutes and can be missed on restart. Errors and duplicate notices are private. The controller keeps the five-second user cooldown, thirty-second duplicate suppression and local abuse limits of 30,000 UTF-16 units per minute and 1.8 million per month. Redis stores counters, settings and short-lived identifiers, never message bodies.
