-- Port Timers: who holds each port, its daily battle hour, protection, and guilds liberated from it.
CREATE TABLE IF NOT EXISTS pb_port_timers (
  guild_id text NOT NULL,
  port_key text NOT NULL,
  owner_tag text,
  window_hour integer CHECK (window_hour BETWEEN 0 AND 23),
  protection_until timestamptz,
  protection_used boolean NOT NULL DEFAULT FALSE,
  notes text NOT NULL DEFAULT '',
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, port_key)
);
-- A guild liberated from a port can't attack it again for 10 days.
CREATE TABLE IF NOT EXISTS pb_port_liberations (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  port_key text NOT NULL,
  liberated_tag text NOT NULL,
  liberated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_by text
);
CREATE INDEX IF NOT EXISTS pb_port_liberations_port_idx ON pb_port_liberations(guild_id, port_key, expires_at DESC);
