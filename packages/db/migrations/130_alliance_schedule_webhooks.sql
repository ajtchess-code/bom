-- One self-updating Port Battle schedule message in each allied guild's own Discord.
CREATE TABLE IF NOT EXISTS pb_alliance_webhooks (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  ally_tag text NOT NULL,
  webhook_id text NOT NULL,
  webhook_name text NOT NULL DEFAULT '',
  token_ciphertext text NOT NULL,
  thread_id text,
  message_id text,
  content_hash text,
  status text NOT NULL DEFAULT 'PENDING',
  last_error text,
  last_synced_at timestamptz,
  retry_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, webhook_id)
);
