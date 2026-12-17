-- Allow Backup Elves who already hold a match to cover an additional dropout's recipient.
ALTER TABLE secret_santa_assignments DROP CONSTRAINT IF EXISTS secret_santa_assignments_pkey;
ALTER TABLE secret_santa_assignments DROP CONSTRAINT IF EXISTS secret_santa_assignments_event_id_recipient_id_key;
ALTER TABLE secret_santa_assignments ADD CONSTRAINT secret_santa_assignments_pkey PRIMARY KEY (event_id, recipient_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_secret_santa_assignments_event_giver_recipient
  ON secret_santa_assignments (event_id, giver_id, recipient_id);
