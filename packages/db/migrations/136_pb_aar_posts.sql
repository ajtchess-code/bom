-- After Action Reports: several screenshots per battle, and the one alliance-chat post that gets edited on update.
CREATE TABLE IF NOT EXISTS pb_aar_images (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  battle_id uuid NOT NULL,
  position integer NOT NULL DEFAULT 0,
  mime text NOT NULL,
  bytes bytea NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pb_aar_images_battle_idx ON pb_aar_images(battle_id, position);
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_revision integer NOT NULL DEFAULT 0;
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_posted_revision integer NOT NULL DEFAULT 0;
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_channel_id text;
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_message_id text;
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_posted_at timestamptz;
ALTER TABLE pb_battle_reviews ADD COLUMN IF NOT EXISTS aar_post_error text;
