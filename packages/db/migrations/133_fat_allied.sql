-- FAT (Plus Sized Pirates) is an allied guild. Saved catalogues override the defaults, and 128 enabled the other
-- allies but not FAT, so mark FAT allied wherever it was saved. Other fields (names, logos, access lists) are kept.
UPDATE pb_discord_settings cfg
SET guild_catalog = (
      SELECT jsonb_agg(
        CASE WHEN saved.guild->>'id' = 'wosb-fd00d70916b9'
               OR upper(COALESCE(NULLIF(saved.guild->>'reference', ''), saved.guild->>'tag')) = 'FAT'
             THEN saved.guild || '{"allied":true}'::jsonb
             ELSE saved.guild END
        ORDER BY saved.position)
      FROM jsonb_array_elements(cfg.guild_catalog) WITH ORDINALITY AS saved(guild, position)
    ),
    updated_at = now()
WHERE jsonb_typeof(cfg.guild_catalog) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(cfg.guild_catalog) AS g(guild)
    WHERE (g.guild->>'id' = 'wosb-fd00d70916b9' OR upper(COALESCE(NULLIF(g.guild->>'reference', ''), g.guild->>'tag')) = 'FAT')
      AND COALESCE((g.guild->>'allied')::boolean, false) = false
  );
