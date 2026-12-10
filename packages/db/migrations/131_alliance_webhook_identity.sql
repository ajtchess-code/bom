-- Which name and logo each allied schedule message was posted under. Discord can't change the sender of an
-- existing message, so when this differs from the guild's current name the message is replaced once.
ALTER TABLE pb_alliance_webhooks ADD COLUMN IF NOT EXISTS posted_as text;
