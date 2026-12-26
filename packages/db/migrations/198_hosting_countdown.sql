-- A calendar date keeps counting down independently of payments and donations.
ALTER TABLE hosting_settings ADD COLUMN IF NOT EXISTS manual_until date;
