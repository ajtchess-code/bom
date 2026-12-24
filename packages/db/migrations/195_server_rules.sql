-- Server rules have a page of their own, and each rule has a short and a full version.
ALTER TABLE community_settings ADD COLUMN IF NOT EXISTS rules_title text NOT NULL DEFAULT 'Server Rules';
ALTER TABLE community_settings ADD COLUMN IF NOT EXISTS rules_intro text NOT NULL DEFAULT '';
ALTER TABLE community_settings ADD COLUMN IF NOT EXISTS rules_revision integer NOT NULL DEFAULT 1;
-- The channel for the rules, from now on.
UPDATE community_settings SET rules_channel_id = '1541885478523904001' WHERE rules_channel_id IS DISTINCT FROM '1541885478523904001';
ALTER TABLE community_settings ALTER COLUMN rules_channel_id SET DEFAULT '1541885478523904001';
