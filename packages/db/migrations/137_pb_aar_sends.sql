-- After Action Reports sent on request to a channel an officer picks (besides the automatic alliance-chat post).
CREATE TABLE IF NOT EXISTS pb_aar_sends (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  battle_id uuid NOT NULL,
  channel_id text NOT NULL,
  requested_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  message_id text,
  error text
);
CREATE INDEX IF NOT EXISTS pb_aar_sends_pending_idx ON pb_aar_sends(guild_id, created_at) WHERE sent_at IS NULL AND error IS NULL;
CREATE INDEX IF NOT EXISTS pb_aar_sends_battle_idx ON pb_aar_sends(battle_id, created_at DESC);
