-- Which changelogs are on Discord, so that a restart does not post them again.
CREATE TABLE IF NOT EXISTS changelog_posts (
  guild_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  message_id TEXT,
  content_hash TEXT NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, number)
);
-- The dashboard no longer lists releases.
DELETE FROM dashboard_notification_reads WHERE notification_key LIKE 'release:%';
