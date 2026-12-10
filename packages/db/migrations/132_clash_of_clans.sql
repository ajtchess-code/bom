-- Clash of Clans division: the clan's public profile and every war it has finished, kept here because the
-- official API only returns recent war log entries and the current Clan War League season.
CREATE TABLE IF NOT EXISTS coc_clan (
  tag text PRIMARY KEY,
  data jsonb NOT NULL,
  capital jsonb,
  league jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coc_wars (
  war_key text PRIMARY KEY,
  clan_tag text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('war', 'cwl')),
  season text,
  league text,
  round int,
  opponent_name text,
  opponent_tag text,
  opponent_badge text,
  team_size int,
  stars int NOT NULL DEFAULT 0,
  opponent_stars int NOT NULL DEFAULT 0,
  destruction numeric NOT NULL DEFAULT 0,
  opponent_destruction numeric NOT NULL DEFAULT 0,
  attack_stats jsonb,
  result text NOT NULL CHECK (result IN ('win', 'lose', 'tie')),
  ended_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coc_wars_wins ON coc_wars (clan_tag, kind, ended_at DESC) WHERE result = 'win';
