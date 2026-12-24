-- Applications start fresh. Older ones keep all their data under another server id, so nothing tracks them
-- and their Discord channels stay as they are.
UPDATE recruitment_completion_jobs SET guild_id='before-reset:'||guild_id,status=CASE WHEN status='COMPLETE' THEN status ELSE 'CANCELLED' END WHERE guild_id NOT LIKE 'before-reset:%';
UPDATE recruitment_trials SET guild_id='before-reset:'||guild_id WHERE guild_id NOT LIKE 'before-reset:%';
UPDATE recruitment_applications SET guild_id='before-reset:'||guild_id WHERE guild_id NOT LIKE 'before-reset:%';
ALTER TABLE recruitment_applications ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';
ALTER TABLE recruitment_applications ADD COLUMN IF NOT EXISTS applicant_message_id TEXT;
ALTER TABLE recruitment_applicant_feedback ADD COLUMN IF NOT EXISTS message_id TEXT;
-- There are no stages any more, so canned responses only send their text.
UPDATE recruitment_canned_responses SET set_status=NULL,set_waiting_on=NULL,requested_item=NULL;
