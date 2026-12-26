# BOM language coverage

English is the primary language. The six translation targets are Spanish, Korean, Simplified Chinese, French, German and Russian. The bot keeps existing additional locales where a feature already supports them.

| Area | Coverage and limits |
| --- | --- |
| Port battles | Signup, schedule and officer banners, matchup headings, thread titles and the signup dictionary now cover all six targets. English stays on the parent post. Guild names, player names, IDs and links retain their original values. Free-form text outside the dictionary can still appear in English. |
| Recruitment | Seven application buttons across two rows. Each language has form labels, validation, status and interview messages. Recruiters work in English. Ticket translation requires the local translation service. |
| News and Discord Translate | All seven languages. News translation keeps one thread for related posts. An unchanged translation is skipped. Existing named threads keep custom names. |
| Voice and Misfit Companion | Seven caption and microphone choices across the worker, service, dashboard and Windows 0.6.1 build. French and German use the multilingual model. Its first load can be slower and require more memory than an already loaded direct language pair. |
| Public rankings | Chinese added to the existing translations. Portuguese retained. |
| Music | French and German now have entries for the shared player dictionary. Hardcoded controls outside that dictionary still need review. |
| Wiki and Ask | The language registry already recognizes all seven. Answer translation quality and specialist terms need separate checks. |

## Next translation work

1. **Rules and onboarding.** The six editable rules and welcome instructions are English. Support reviewed translations of each short and full rule, tied to the current revision, before publishing them as official policy.
2. **Member dashboard.** Prioritize signup changes, assigned ships, late arrival, withdrawal, reminders and trial decisions. Move literal English into shared message keys. Preserve Discord timestamps, mentions, guild tags, and player names.
3. **Game terminology.** The offline glossary has five columns. Add verified French and German game strings for ships, ports and ammunition. Until then the matchup renderer preserves the supplied port name and the general translator handles ordinary text.
4. **Administration.** Localize hosting, alliance webhook setup, form validation and error messages after member workflows. Keep internal identifiers and logs stable.

## Release checks

- Run the language coverage tests, Misfit tests and Windows menu harness. Inspect all 18 translated banner assets at message size.
- On staging, check two live French and German microphones and both directions of a recruitment conversation. Measure model load time and missed captions while news translations run.
- Confirm the original Discord post and its replies remain accessible when the separate thread creation notice is removed. Startup checks the most recent 100 messages per configured news and port battle channel. Live cleanup is restricted to the bot’s own thread creation notices in the configured guild.
