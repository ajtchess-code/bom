-- Winter Event: Heavy Shot & Saxon Shot fort donations + ranked Discord embed state
CREATE TABLE IF NOT EXISTS winter_event_donations (
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  ammo_type TEXT NOT NULL CHECK (ammo_type IN ('HEAVY_SHOT', 'SAXON_SHOT')),
  amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  port_name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  voided_at TIMESTAMPTZ,
  voided_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_winter_event_donations_guild_active
  ON winter_event_donations (guild_id, created_at DESC)
  WHERE voided_at IS NULL;

CREATE TABLE IF NOT EXISTS winter_event_board (
  guild_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  content_hash TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
