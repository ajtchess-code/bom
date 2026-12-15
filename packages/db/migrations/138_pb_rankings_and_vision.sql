-- Battle Report Scoreboard Extraction, Rankings & Automatic Letter Ratings.
-- Stores per-image AI vision extractions (cached by image sha256), battle-level scoreboard metadata,
-- merged per-player stats for both friendly and enemy sides, manual IGN-to-Discord links,
-- and tracks auto vs. manual rating source on pb_player_ratings.

CREATE TABLE IF NOT EXISTS pb_aar_image_extractions (
  image_id uuid PRIMARY KEY REFERENCES pb_aar_images(id) ON DELETE CASCADE,
  guild_id text NOT NULL,
  battle_id uuid NOT NULL REFERENCES pb_battles(id) ON DELETE CASCADE,
  image_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','skipped','error')),
  is_scoreboard boolean NOT NULL DEFAULT false,
  provider text,
  model text,
  raw_json jsonb,
  error text,
  extracted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pb_aar_image_extractions_battle_idx ON pb_aar_image_extractions(guild_id, battle_id);

CREATE TABLE IF NOT EXISTS pb_aar_scoreboard_meta (
  battle_id uuid PRIMARY KEY REFERENCES pb_battles(id) ON DELETE CASCADE,
  guild_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','parsed','no_scoreboard','error')),
  friendly_side text CHECK (friendly_side IN ('left','right')),
  extracted_port_name text,
  extracted_outcome text,
  reporter_name text,
  reporter_ship text,
  top_medal text,
  reward_gold integer,
  reward_xp integer,
  reward_medals integer,
  reward_war_points integer,
  ally_count integer NOT NULL DEFAULT 0,
  enemy_count integer NOT NULL DEFAULT 0,
  battle_size_label text,
  enemy_guild_tag text,
  enemy_faction text,
  timer_hour integer CHECK (timer_hour BETWEEN 0 AND 23),
  unmatched_ally_count integer NOT NULL DEFAULT 0,
  images_fingerprint text,
  error text,
  parsed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pb_aar_scoreboard_meta_status_idx ON pb_aar_scoreboard_meta(guild_id, status);

CREATE TABLE IF NOT EXISTS pb_aar_player_stats (
  id uuid PRIMARY KEY,
  battle_id uuid NOT NULL REFERENCES pb_battles(id) ON DELETE CASCADE,
  guild_id text NOT NULL,
  side text NOT NULL CHECK (side IN ('ALLY','ENEMY')),
  ign text NOT NULL,
  ign_key text NOT NULL,
  discord_user_id text,
  player_key text NOT NULL,
  guild_tag text,
  rank_in_side integer NOT NULL DEFAULT 0,
  xp integer NOT NULL DEFAULT 0,
  damage integer NOT NULL DEFAULT 0,
  kills integer NOT NULL DEFAULT 0,
  deaths integer NOT NULL DEFAULT 0,
  ship_name text,
  ship_rate integer,
  fleet_role text,
  is_reporter boolean NOT NULL DEFAULT false,
  is_fleet_admiral boolean NOT NULL DEFAULT false,
  match_method text NOT NULL DEFAULT 'unmatched' CHECK (match_method IN ('manual_link','profile_ign','signup','discord_nick','fuzzy','unmatched')),
  match_confidence numeric(4,3) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (battle_id, side, ign_key)
);
CREATE INDEX IF NOT EXISTS pb_aar_player_stats_player_idx ON pb_aar_player_stats(guild_id, side, player_key);
CREATE INDEX IF NOT EXISTS pb_aar_player_stats_ign_idx ON pb_aar_player_stats(guild_id, ign_key);
CREATE INDEX IF NOT EXISTS pb_aar_player_stats_discord_idx ON pb_aar_player_stats(guild_id, discord_user_id);
CREATE INDEX IF NOT EXISTS pb_aar_player_stats_ship_idx ON pb_aar_player_stats(guild_id, ship_name);
CREATE INDEX IF NOT EXISTS pb_aar_player_stats_rate_idx ON pb_aar_player_stats(guild_id, ship_rate);

CREATE TABLE IF NOT EXISTS pb_player_ign_links (
  guild_id text NOT NULL,
  ign_key text NOT NULL,
  ign_display text NOT NULL,
  discord_user_id text,
  player_key text NOT NULL,
  side text NOT NULL DEFAULT 'ALLY' CHECK (side IN ('ALLY','ENEMY')),
  guild_tag text,
  linked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, ign_key)
);

ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'legacy';
ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS auto_score numeric(6,2);
ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS auto_battles integer NOT NULL DEFAULT 0;

DO $$
DECLARE r record;
BEGIN
  IF to_regclass('bom_ai_routes') IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'bom_ai_routes'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%''aar''%'
  ) THEN
    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'bom_ai_routes'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%feature%'
    LOOP
      EXECUTE format('ALTER TABLE bom_ai_routes DROP CONSTRAINT %I', r.conname);
    END LOOP;
    ALTER TABLE bom_ai_routes ADD CONSTRAINT bom_ai_routes_feature_check CHECK (feature IN ('banter','wiki','sentinel','aar'));
  END IF;
END $$;
