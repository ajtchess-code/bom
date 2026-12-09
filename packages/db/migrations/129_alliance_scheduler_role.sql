-- Discord role that lets leaders and officers of allied guilds schedule their own Port Battles.
ALTER TABLE pb_discord_settings ADD COLUMN IF NOT EXISTS alliance_scheduler_role_id text;
