-- Port battle simplification.
-- Each signup records which guild the captain flies for, so BOM's reserved places in a defended 20v20 can be
-- counted. Older signups have no tag: members tied to a Discord account count as BOM, name-only guests don't.
ALTER TABLE pb_signups ADD COLUMN IF NOT EXISTS guild_tag text;

-- The red flare duty is retired; only the gold flare remains.
UPDATE pb_signups SET flare_duty = NULL WHERE flare_duty = 'Red Flare';
UPDATE pb_signups
SET flare_capabilities = COALESCE(
  (SELECT jsonb_agg(f) FROM jsonb_array_elements(flare_capabilities) AS f WHERE f <> '"Red Flare"'::jsonb),
  '[]'::jsonb)
WHERE flare_capabilities @> '["Red Flare"]'::jsonb;

-- Officers' private Rating for each player (S+ down to F-), shown only to dashboard officers on the signup board.
-- Keyed by Discord user ID, or "guest:<name>" for name-only guests.
CREATE TABLE IF NOT EXISTS pb_player_ratings (
  guild_id text NOT NULL,
  player_key text NOT NULL,
  rating text NOT NULL CHECK (rating IN ('S+','S','A','B','C','D','F','F-')),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, player_key)
);
