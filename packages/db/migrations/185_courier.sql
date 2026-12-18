CREATE TABLE IF NOT EXISTS courier_runs (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  poster_id text NOT NULL,
  poster_name text NOT NULL,
  item text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  weight numeric(15,3) NOT NULL CHECK (weight > 0),
  origin text NOT NULL,
  destination text NOT NULL,
  payment numeric(15,2) NOT NULL CHECK (payment > 0),
  tax numeric(15,2) NOT NULL CHECK (tax >= 0 AND tax <= payment),
  net numeric(15,2) GENERATED ALWAYS AS (payment-tax) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  carrier_id text,
  carrier_name text,
  slot smallint CHECK (slot BETWEEN 1 AND 5),
  picked_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  dm_due timestamptz,
  dm_attempts integer NOT NULL DEFAULT 0,
  dm_sent timestamptz,
  CHECK (carrier_id IS DISTINCT FROM poster_id),
  CHECK ((carrier_id IS NULL) = (picked_at IS NULL)),
  CHECK ((slot IS NOT NULL) = (carrier_id IS NOT NULL AND completed_at IS NULL)),
  CHECK (completed_at IS NULL OR carrier_id IS NOT NULL),
  CHECK (cancelled_at IS NULL OR carrier_id IS NULL)
);
-- The same five slots are shared by Discord and dashboard requests.
CREATE UNIQUE INDEX IF NOT EXISTS courier_active_slot ON courier_runs(guild_id,carrier_id,slot) WHERE slot IS NOT NULL;
CREATE INDEX IF NOT EXISTS courier_board ON courier_runs(guild_id,created_at) WHERE carrier_id IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS courier_history ON courier_runs(guild_id,carrier_id,completed_at);
CREATE INDEX IF NOT EXISTS courier_posts ON courier_runs(guild_id,poster_id,created_at);
CREATE INDEX IF NOT EXISTS courier_notifications ON courier_runs(guild_id,dm_due) WHERE dm_due IS NOT NULL;
CREATE TABLE IF NOT EXISTS courier_messages (
  guild_id text NOT NULL, channel_id text NOT NULL, page integer NOT NULL,
  message_id text NOT NULL, digest text NOT NULL,
  PRIMARY KEY(guild_id,channel_id,page)
);
