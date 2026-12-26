CREATE TABLE IF NOT EXISTS misfit_push_keys (
  guild_id text PRIMARY KEY, public_key text NOT NULL, secret text NOT NULL
);
CREATE TABLE IF NOT EXISTS misfit_devices (
  guild_id text NOT NULL, user_id text NOT NULL, endpoint_hash text PRIMARY KEY,
  subscription text NOT NULL, locale text NOT NULL, zone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS misfit_recipient ON misfit_devices(guild_id,user_id);
CREATE TABLE IF NOT EXISTS pb_push_invites (
  battle_id uuid NOT NULL REFERENCES pb_battles(id) ON DELETE CASCADE,
  guild_id text NOT NULL, user_id text NOT NULL, requested_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'QUEUED', PRIMARY KEY (battle_id,user_id)
);
CREATE INDEX IF NOT EXISTS misfit_pending ON pb_push_invites(guild_id,status,created_at);
