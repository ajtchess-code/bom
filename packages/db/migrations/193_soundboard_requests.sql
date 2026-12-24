-- How loud a requested soundboard clip plays, from 0 to 1.
ALTER TABLE guild_media_requests ADD COLUMN IF NOT EXISTS volume REAL NOT NULL DEFAULT 1;
