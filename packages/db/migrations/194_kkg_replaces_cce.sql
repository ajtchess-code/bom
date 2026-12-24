-- KKG replaced CCE in the BOM alliance: guild catalogue, alliance memberships and agreements. Runs once per server.
DO $$
DECLARE
  gid text;
  dip jsonb;
  aid text;
BEGIN
  FOR gid IN SELECT guild_id FROM pb_discord_settings UNION SELECT guild_id FROM wosb_diplomacy LOOP
    IF EXISTS (SELECT 1 FROM wosb_snapshot_seeds WHERE guild_id = gid AND seed_key = 'alliance-kkg-2026-12') THEN
      CONTINUE;
    END IF;

    UPDATE pb_discord_settings SET guild_catalog = (
      SELECT COALESCE(jsonb_agg(CASE upper(COALESCE(g->>'tag', ''))
        WHEN 'CCE' THEN g || '{"allied": false}'::jsonb
        WHEN 'KKG' THEN g || '{"allied": true}'::jsonb
        ELSE g END ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(guild_catalog) WITH ORDINALITY AS x(g, n)
    ), updated_at = CURRENT_TIMESTAMP
    WHERE guild_id = gid AND jsonb_typeof(guild_catalog) = 'array';

    SELECT data INTO dip FROM wosb_diplomacy WHERE guild_id = gid;
    IF dip IS NOT NULL AND jsonb_typeof(dip) = 'object' THEN
      SELECT m->>'allianceId' INTO aid FROM jsonb_array_elements(COALESCE(dip->'memberships', '[]'::jsonb)) AS m
        WHERE upper(split_part(COALESCE(m->>'guildTag', ''), '::', 1)) = 'BOM' LIMIT 1;
      IF aid IS NOT NULL THEN
        dip := dip || jsonb_build_object(
          -- CCE leaves BOM's alliance, but keeps any other. KKG takes the place.
          'memberships', (SELECT COALESCE(jsonb_agg(m), '[]'::jsonb) FROM jsonb_array_elements(dip->'memberships') AS m
            WHERE NOT (m->>'allianceId' = aid AND upper(split_part(COALESCE(m->>'guildTag', ''), '::', 1)) IN ('CCE', 'KKG')))
            || jsonb_build_array(jsonb_build_object('guildTag', 'KKG', 'allianceId', aid)),
          'relations', (SELECT COALESCE(jsonb_agg(r), '[]'::jsonb) FROM jsonb_array_elements(COALESCE(dip->'relations', '[]'::jsonb)) AS r
            WHERE NOT (r->>'status' = 'ALLIED' AND (
              upper(split_part(COALESCE(r->>'from', ''), '::', 1)) = 'GUILD:CCE' AND (r->>'to' = 'alliance:' || aid OR upper(split_part(COALESCE(r->>'to', ''), '::', 1)) = 'GUILD:BOM')
              OR upper(split_part(COALESCE(r->>'to', ''), '::', 1)) = 'GUILD:CCE' AND (r->>'from' = 'alliance:' || aid OR upper(split_part(COALESCE(r->>'from', ''), '::', 1)) = 'GUILD:BOM')))),
          'trackedGuilds', COALESCE(dip->'trackedGuilds', '[]'::jsonb) || CASE WHEN EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(COALESCE(dip->'trackedGuilds', '[]'::jsonb)) AS t WHERE upper(split_part(t, '::', 1)) = 'KKG') THEN '[]'::jsonb ELSE '["KKG"]'::jsonb END
        );
        UPDATE wosb_diplomacy SET data = dip, revision = COALESCE(revision, 0) + 1, updated_by = 'alliance-kkg-2026-12', updated_at = now() WHERE guild_id = gid;
      END IF;
    END IF;

    INSERT INTO wosb_snapshot_seeds(guild_id, seed_key) VALUES (gid, 'alliance-kkg-2026-12') ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
