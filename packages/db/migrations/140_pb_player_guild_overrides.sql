-- Persist officer-assigned player guild tags so allies and enemies keep their guild across AAR rescans.

CREATE TABLE IF NOT EXISTS pb_player_guild_overrides (
  guild_id text NOT NULL,
  player_key text NOT NULL,
  guild_tag text NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, player_key)
);

CREATE INDEX IF NOT EXISTS pb_player_guild_overrides_guild_tag_idx
  ON pb_player_guild_overrides(guild_id, guild_tag);
