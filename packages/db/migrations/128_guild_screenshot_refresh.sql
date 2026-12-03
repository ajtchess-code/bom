-- Refresh saved faction observations and enable the four new signup guilds.
-- Preserve locally configured names, logos, and Discord access lists.
WITH backups AS (
  INSERT INTO pb_guild_catalogue_backups (revision, guild_id, guild_catalog)
  SELECT '2026-12-03-screenshots', guild_id::text, guild_catalog
  FROM pb_discord_settings
  ON CONFLICT (revision, guild_id) DO NOTHING
  RETURNING guild_id
), refresh AS (
  SELECT value AS guild
  FROM jsonb_array_elements($observations$[
    {"id":"wosb-dcbd1be963ac","tag":"BOM","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-634b1ba30c6c","tag":"DED","allied":true,"faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-496e1ef01405","tag":"UBG","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-084ae9bff284","tag":"WO.","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-82c173e70056","tag":"PAL","allied":true,"faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-6767f2f5e32f","tag":"FLN","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-e131d2e5b521","tag":"VLK","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-fd00d70916b9","tag":"FAT","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-4869247f5c2a","tag":"ATF","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-2ceb665108b1","tag":"SVA","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-7403017ae802","tag":"DPS","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-1f95afa16734","tag":"BR","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-4395d822e45f","tag":"HDP","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-1500d9a02837","tag":"HDM","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-082fa23333d5","tag":"PRB","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-12d5138884df","tag":"WYC","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-e1a36a451b9d","tag":"TNC","allied":true,"faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-1c898b178441","tag":"KKG","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-fb62acbbc598","tag":"AK+","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-cbea74212ffa","tag":"MSM","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-cc85a60b3457","tag":"DVS","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-28ab36eeba8d","tag":"ATK","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-530ae838a6b1","tag":"T.E","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-e4fc148bd98d","tag":"FTA","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-3a5816e01fc7","tag":"IRS","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-7a09469f3e18","tag":"MiT","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-pkd","tag":"PKD","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-cde0bff9b487","tag":"QRY","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-4637d85c2cdc","tag":"R R","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-one","tag":"ONE","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-ohn","tag":"OHN","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-shadow-outcasts","tag":"!@%","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-0316be8d233e","tag":"☠PC","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-pck","tag":"pck","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-86ef3d709183","tag":"⚓☠⚓","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-qcs","tag":"QCS","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-16a118ee1416","tag":"C P","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-af95ddf8461e","tag":"FDM","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-sad","tag":"SAD","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-57571af76029","tag":"WAP","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-vet","tag":"VET","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-tea","tag":"TEA","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-b31aa8a621ba","tag":"W.G","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-obs","tag":"OBS","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 3 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-aes","tag":"AES","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-d88717ebbac1","tag":"DSC","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-3158a5bb21c6","tag":"USF","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-45f32de360ed","tag":"BBc","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-tun","tag":"TUN","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-d49436f47542","tag":"TMA","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-75786e88cade","tag":"D&T","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-c0b67dbea714","tag":"海神殿","faction":"Antilia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-anti-social","tag":"^$^","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-lia","tag":"LIA","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-e1421c065847","tag":"PvP","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-nwh","tag":"NWH","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-puf","tag":"PUF","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-pew","tag":"PEW","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-43e632f6f90c","tag":"FPV","faction":"Hispaniola","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-2ffbd91b26c3","tag":"ANZ","faction":"Pirates","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-20261203-brd","tag":"BRD","faction":"Trade Union","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 4 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots"},
    {"id":"wosb-772f809d7e56","tag":"CCE","allied":true}
  ]$observations$::jsonb)
), new_allies AS (
  SELECT value AS guild
  FROM jsonb_array_elements($allies$[
    {"id":"wosb-634b1ba30c6c","tag":"DED","name":"Dead Man’s Chest","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots","previousNames":["Dead Man's Chest"],"allied":true},
    {"id":"wosb-82c173e70056","tag":"PAL","name":"PALADINS","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 1 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots","allied":true},
    {"id":"wosb-772f809d7e56","tag":"CCE","name":"Captain’s Council","faction":"Antilia","verifiedAt":"2026-10-22","sourceScreenshot":"Screenshot 2026-10-22 145203.png","catalogueRevision":"2026-10-22-screenshots","previousNames":["Captain's Council"],"allied":true},
    {"id":"wosb-e1a36a451b9d","tag":"TNC","name":"The Nomad Captains","faction":"Kai & Severia","verifiedAt":"2026-12-03","sourceScreenshot":"Guild Ranking screenshot 2 (2026-12-03)","catalogueRevision":"2026-12-03-screenshots","allied":true}
  ]$allies$::jsonb)
), catalogs AS (
  SELECT cfg.guild_id,
    CASE WHEN jsonb_typeof(cfg.guild_catalog) = 'array' THEN cfg.guild_catalog ELSE '[]'::jsonb END AS existing
  FROM pb_discord_settings cfg
  JOIN backups ON backups.guild_id = cfg.guild_id::text
), refreshed AS (
  SELECT cfg.guild_id,
    COALESCE((
      SELECT jsonb_agg(
        CASE WHEN observation.guild IS NULL THEN saved.guild
          ELSE saved.guild || (observation.guild - 'id' - 'tag') END
        ORDER BY saved.position
      )
      FROM jsonb_array_elements(cfg.existing) WITH ORDINALITY AS saved(guild, position)
      LEFT JOIN LATERAL (
        SELECT guild
        FROM refresh
        WHERE guild->>'id' = saved.guild->>'id'
          OR guild->>'tag' = COALESCE(NULLIF(saved.guild->>'reference', ''), saved.guild->>'tag')
        ORDER BY (guild->>'id' = saved.guild->>'id') DESC NULLS LAST
        LIMIT 1
      ) observation ON true
    ), '[]'::jsonb) ||
    COALESCE((
      SELECT jsonb_agg(ally.guild ORDER BY ally.guild->>'tag')
      FROM new_allies ally
      WHERE NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(cfg.existing) AS saved(guild)
        WHERE saved.guild->>'id' = ally.guild->>'id'
          OR COALESCE(NULLIF(saved.guild->>'reference', ''), saved.guild->>'tag') = ally.guild->>'tag'
      )
    ), '[]'::jsonb) AS guild_catalog
  FROM catalogs cfg
)
UPDATE pb_discord_settings cfg
SET guild_catalog = refreshed.guild_catalog, updated_at = now()
FROM refreshed
WHERE cfg.guild_id = refreshed.guild_id
  AND cfg.guild_catalog IS DISTINCT FROM refreshed.guild_catalog;
