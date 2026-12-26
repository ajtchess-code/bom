# Tests, alerts and backups

## Tests

GitHub builds the bot and runs every test on each pull request (`.github/workflows/tests.yml`). The host installs the newest `main` at its next start, so do not merge while the check is red.

## Alerts

Choose the channels in **Admin → Diagnostics → Alerts**. Nothing is posted until a channel is chosen. The bot needs View Channel and Send Messages there.

| Alert | When |
|---|---|
| Crashes and freezes | A part of the bot stopped, did not respond for 2 minutes, or was not connected to Discord for 10 minutes. It is started again by itself. |
| Failed updates | A new version did not install or build and the previous one is running, or the database could not be updated. |
| Backups | The nightly backup failed. |

The same problem is reported once in 15 minutes. The alerts come from `scripts/novonode.mjs`, which starts everything. If that itself or the whole host is down, no alert can be sent.

## Backups

Every night at 09:00 UTC (`BACKUP_HOUR_UTC`), `scripts/backup.mjs` copies the whole database into one encrypted file, reads it back to check it, and keeps the newest 7 in `data/backups`. Measurements and live state are left out, because the bot fills them again. **Admin → Diagnostics → Backups** shows the last ones. To make one now: `node scripts/backup.mjs`.

Two things to set up once:

1. **`BACKUP_KEY`**: a long random text. Keep a copy outside the host. Without it, a backup cannot be opened. Keep a copy of the whole `.env` too: it holds the key for the saved credentials.
2. **A second storage.** A backup on the same host does not help when the host is lost. With Cloudflare R2: make a private bucket, make an API token with *Object Read & Write* for that bucket, and set `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_KEY_ID` and `BACKUP_S3_SECRET`.

Files on the host's disk, such as uploaded branding pictures in `data/branding`, are not in the backup.

### Put a backup back

1. Make a new, empty PostgreSQL database. The tool refuses a database that has tables, so it cannot damage the one in use.
2. With the same `BACKUP_KEY` in `.env`, run:
   ```
   node scripts/restore-backup.mjs data/backups/<file>.bombackup --into postgresql://user:password@host:5432/newdatabase
   ```
3. Point `DATABASE_URL` (or the `POSTGRES_…` settings) at the new database and start the bot.
