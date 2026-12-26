-- Where the bot reports its own problems. No row or no channel: that kind is off.
CREATE TABLE IF NOT EXISTS bot_alert_channels(
  guild_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('CRASH','BACKUP','UPDATE')),
  channel_id text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(guild_id,kind)
);
-- One row for each nightly backup, for the Admin page.
CREATE TABLE IF NOT EXISTS backup_runs(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  finished_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ok boolean NOT NULL,
  file text,
  bytes bigint,
  tables int,
  rows bigint,
  offsite boolean NOT NULL DEFAULT FALSE,
  error text
);
CREATE INDEX IF NOT EXISTS backup_runs_finished_idx ON backup_runs(finished_at DESC);
