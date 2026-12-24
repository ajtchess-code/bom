-- Guilds that joined or left the alliance, and people who asked for their guild's role.
CREATE TABLE IF NOT EXISTS alliance_guild_log (
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  action TEXT NOT NULL,
  role_id TEXT NOT NULL,
  prefix TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  total INTEGER NOT NULL DEFAULT 0,
  removed JSONB NOT NULL DEFAULT '[]'::jsonb,
  problem TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS alliance_guild_log_recent ON alliance_guild_log(guild_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS alliance_guild_log_running ON alliance_guild_log(guild_id, role_id) WHERE status='RUNNING';
CREATE TABLE IF NOT EXISTS alliance_requests (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  channel_id TEXT,
  message_id TEXT,
  decided_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS alliance_requests_one_open ON alliance_requests(guild_id, user_id) WHERE status IN ('PENDING','PROCESSING');
