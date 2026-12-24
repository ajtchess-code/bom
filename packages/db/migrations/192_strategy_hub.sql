-- Battle preps are temporary unless a player saves them (up to 5 each). Everything that exists today counts as saved.
ALTER TABLE prep_review_sessions ADD COLUMN IF NOT EXISTS saved boolean;
UPDATE prep_review_sessions SET saved=true WHERE saved IS NULL;
ALTER TABLE prep_review_sessions ALTER COLUMN saved SET DEFAULT false, ALTER COLUMN saved SET NOT NULL;
-- When it was last opened or changed. Existing preps start their three months now.
ALTER TABLE prep_review_sessions ADD COLUMN IF NOT EXISTS touched_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_prep_review_sessions_touched ON prep_review_sessions(touched_at) WHERE kind='PREP';

-- A deleted After Action Report stays in the archive for a year and can be restored to the status it had.
ALTER TABLE pb_battles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE pb_battles ADD COLUMN IF NOT EXISTS deleted_by text;
ALTER TABLE pb_battles ADD COLUMN IF NOT EXISTS deleted_status text;
CREATE INDEX IF NOT EXISTS idx_pb_battles_deleted ON pb_battles(deleted_at) WHERE deleted_at IS NOT NULL;
