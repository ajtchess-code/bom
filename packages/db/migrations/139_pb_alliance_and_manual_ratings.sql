-- Keep manual officer ratings adjustable by future OCR battles,
-- and update default alliance membership (BOM, FAT, CCE, DED, PAL, TNC; DPS no longer allied).

ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_anchor_score numeric(6,2);
ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_battles_at_set integer;
ALTER TABLE pb_player_ratings ADD COLUMN IF NOT EXISTS manual_set_at timestamptz;

CREATE TABLE IF NOT EXISTS wosb_snapshot_seeds (
  guild_id text NOT NULL,
  seed_key text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, seed_key)
);

DO $alliance$
DECLARE
  gid text;
  cur_catalog jsonb;
  new_catalog jsonb;
  cur_dip jsonb;
  new_dip jsonb;
  bom_aid text;
  alliances jsonb;
  tracked jsonb;
  memberships jsonb;
  relations jsonb;
  allied_tags text[] := ARRAY['BOM', 'FAT', 'CCE', 'DED', 'PAL', 'TNC'];
  t text;
BEGIN
  FOR gid IN
    SELECT guild_id FROM pb_discord_settings
    UNION
    SELECT guild_id FROM wosb_diplomacy
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(gid || ':alliance-update-2026-12'));
    IF EXISTS (
      SELECT 1 FROM wosb_snapshot_seeds
      WHERE guild_id = gid AND seed_key = 'alliance-update-2026-12'
    ) THEN
      CONTINUE;
    END IF;

    -- 1. Update saved guild_catalog (remove DPS allied flag, mark FAT/CCE/DED/PAL/TNC allied)
    SELECT guild_catalog INTO cur_catalog
    FROM pb_discord_settings
    WHERE guild_id = gid;

    IF cur_catalog IS NOT NULL AND jsonb_typeof(cur_catalog) = 'array' THEN
      SELECT COALESCE(jsonb_agg(
        CASE
          WHEN upper(COALESCE(elem->>'tag', '')) = 'DPS'
            THEN (elem - 'allied') || jsonb_build_object('allied', false)
          WHEN upper(COALESCE(elem->>'tag', '')) = ANY(ARRAY['FAT', 'CCE', 'DED', 'PAL', 'TNC'])
            THEN elem || jsonb_build_object('allied', true)
          ELSE elem
        END
      ), '[]'::jsonb)
      INTO new_catalog
      FROM jsonb_array_elements(cur_catalog) AS elem;

      UPDATE pb_discord_settings
      SET guild_catalog = new_catalog,
          updated_at = CURRENT_TIMESTAMP
      WHERE guild_id = gid;
    END IF;

    -- 2. Update wosb_diplomacy memberships & ALLIED edges
    SELECT data INTO cur_dip
    FROM wosb_diplomacy
    WHERE guild_id = gid;

    IF cur_dip IS NOT NULL AND jsonb_typeof(cur_dip) = 'object' THEN
      alliances := COALESCE(cur_dip->'alliances', '[]'::jsonb);

      SELECT m->>'allianceId' INTO bom_aid
      FROM jsonb_array_elements(COALESCE(cur_dip->'memberships', '[]'::jsonb)) AS m
      WHERE upper(COALESCE(m->>'guildTag', '')) = 'BOM'
         OR upper(COALESCE(m->>'guildTag', '')) LIKE 'BOM::%'
      LIMIT 1;

      IF bom_aid IS NULL THEN
        IF EXISTS (
          SELECT 1 FROM jsonb_array_elements(alliances) AS a
          WHERE a->>'id' = 'pirate'
        ) THEN
          bom_aid := 'pirate';
        ELSE
          bom_aid := 'bom-alliance';
        END IF;
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(alliances) AS a
        WHERE a->>'id' = bom_aid
      ) THEN
        alliances := alliances || jsonb_build_array(
          jsonb_build_object('id', bom_aid, 'name', 'BOM Alliance', 'color', '#d8ad44')
        );
      END IF;

      -- Ensure all current alliance guilds are in trackedGuilds
      tracked := COALESCE(cur_dip->'trackedGuilds', '[]'::jsonb);
      FOREACH t IN ARRAY allied_tags LOOP
        IF NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(tracked) AS x
          WHERE upper(x) = t OR upper(x) LIKE t || '::%'
        ) THEN
          tracked := tracked || jsonb_build_array(t);
        END IF;
      END LOOP;

      -- Remove DPS from BOM alliance & reset alliance memberships for BOM/FAT/CCE/DED/PAL/TNC
      SELECT COALESCE(jsonb_agg(m), '[]'::jsonb)
      INTO memberships
      FROM jsonb_array_elements(COALESCE(cur_dip->'memberships', '[]'::jsonb)) AS m
      WHERE NOT (
        upper(COALESCE(m->>'guildTag', '')) = ANY(allied_tags) OR upper(COALESCE(m->>'guildTag', '')) LIKE ANY(ARRAY['BOM::%','FAT::%','CCE::%','DED::%','PAL::%','TNC::%'])
      )
      AND NOT (
        (upper(COALESCE(m->>'guildTag', '')) = 'DPS' OR upper(COALESCE(m->>'guildTag', '')) LIKE 'DPS::%')
        AND COALESCE(m->>'allianceId', '') = bom_aid
      );

      FOREACH t IN ARRAY allied_tags LOOP
        IF NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(memberships) AS m
          WHERE (upper(COALESCE(m->>'guildTag', '')) = t OR upper(COALESCE(m->>'guildTag', '')) LIKE t || '::%')
            AND COALESCE(m->>'allianceId', '') = bom_aid
        ) THEN
          memberships := memberships || jsonb_build_array(
            jsonb_build_object('guildTag', t, 'allianceId', bom_aid)
          );
        END IF;
      END LOOP;

      -- Remove direct ALLIED relations between DPS and any member of the BOM alliance
      SELECT COALESCE(jsonb_agg(r), '[]'::jsonb)
      INTO relations
      FROM jsonb_array_elements(COALESCE(cur_dip->'relations', '[]'::jsonb)) AS r
      WHERE NOT (
        COALESCE(r->>'status', '') = 'ALLIED'
        AND (
          (
            (upper(COALESCE(r->>'from', '')) = 'GUILD:DPS' OR upper(COALESCE(r->>'from', '')) LIKE 'GUILD:DPS::%')
            AND (
              COALESCE(r->>'to', '') = 'alliance:' || bom_aid
              OR upper(COALESCE(r->>'to', '')) = ANY(ARRAY['GUILD:BOM','GUILD:FAT','GUILD:CCE','GUILD:DED','GUILD:PAL','GUILD:TNC'])
              OR upper(COALESCE(r->>'to', '')) LIKE ANY(ARRAY['GUILD:BOM::%','GUILD:FAT::%','GUILD:CCE::%','GUILD:DED::%','GUILD:PAL::%','GUILD:TNC::%'])
            )
          )
          OR (
            (upper(COALESCE(r->>'to', '')) = 'GUILD:DPS' OR upper(COALESCE(r->>'to', '')) LIKE 'GUILD:DPS::%')
            AND (
              COALESCE(r->>'from', '') = 'alliance:' || bom_aid
              OR upper(COALESCE(r->>'from', '')) = ANY(ARRAY['GUILD:BOM','GUILD:FAT','GUILD:CCE','GUILD:DED','GUILD:PAL','GUILD:TNC'])
              OR upper(COALESCE(r->>'from', '')) LIKE ANY(ARRAY['GUILD:BOM::%','GUILD:FAT::%','GUILD:CCE::%','GUILD:DED::%','GUILD:PAL::%','GUILD:TNC::%'])
            )
          )
        )
      );

      new_dip := cur_dip || jsonb_build_object(
        'alliances', alliances,
        'trackedGuilds', tracked,
        'memberships', memberships,
        'relations', relations
      );

      UPDATE wosb_diplomacy
      SET data = new_dip,
          revision = COALESCE(revision, 0) + 1,
          updated_by = 'alliance-update-2026-12',
          updated_at = now()
      WHERE guild_id = gid;
    END IF;

    INSERT INTO wosb_snapshot_seeds (guild_id, seed_key)
    VALUES (gid, 'alliance-update-2026-12');
  END LOOP;
END $alliance$;
