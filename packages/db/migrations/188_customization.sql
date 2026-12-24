-- Role, emoji and sticker requests: review in the Admiralty chat, with their message remembered so that it can be updated.
ALTER TABLE custom_role_requests ADD COLUMN IF NOT EXISTS tertiary_color INTEGER;
ALTER TABLE guild_media_requests ADD COLUMN IF NOT EXISTS discord_message_id TEXT;
ALTER TABLE guild_media_requests ADD COLUMN IF NOT EXISTS review_channel_id TEXT;
ALTER TABLE custom_role_requests ADD COLUMN IF NOT EXISTS review_channel_id TEXT;
ALTER TABLE membership_settings ADD COLUMN IF NOT EXISTS custom_role_approval_channel_id TEXT;
ALTER TABLE membership_settings ALTER COLUMN custom_role_approval_channel_id SET DEFAULT '1535491287271346317';
UPDATE membership_settings SET custom_role_approval_channel_id='1535491287271346317';
-- Custom roles go directly below this role.
ALTER TABLE membership_settings ADD COLUMN IF NOT EXISTS custom_role_anchor_role_id TEXT;
ALTER TABLE membership_settings ALTER COLUMN custom_role_anchor_role_id SET DEFAULT '1559266375116263605';
UPDATE membership_settings SET custom_role_anchor_role_id='1559266375116263605';
