-- What alliance guilds show about themselves, and donations towards hosting.
CREATE TABLE IF NOT EXISTS alliance_guild_profiles (
  guild_id text NOT NULL,
  role_id text NOT NULL,
  tag text NOT NULL,
  invite_code text,
  invite_name text,
  logo bytea,
  logo_file text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, role_id)
);
CREATE TABLE IF NOT EXISTS hosting_settings (
  guild_id text PRIMARY KEY,
  monthly_cost numeric(10,2) NOT NULL DEFAULT 19 CHECK (monthly_cost > 0),
  -- Hosting is paid up to this day. The next bill is due on it.
  paid_until date NOT NULL,
  approver_id text,
  paypal_client_id text,
  paypal_secret text,
  paypal_from timestamptz,
  paypal_checked_at timestamptz,
  paypal_error text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS donations (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('PAYPAL','MANUAL')),
  external_id text,
  donor_name text NOT NULL,
  shown_name text,
  user_id text,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'USD',
  note text NOT NULL DEFAULT '',
  donated_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COUNTED','IGNORED')),
  asked_at timestamptz,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, external_id)
);
CREATE INDEX IF NOT EXISTS donations_status ON donations (guild_id, status, donated_at DESC);
-- Each month of hosting: how much of it came from donations.
CREATE TABLE IF NOT EXISTS hosting_payments (
  guild_id text NOT NULL,
  month date NOT NULL,
  cost numeric(10,2) NOT NULL,
  from_donations numeric(10,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, month)
);
