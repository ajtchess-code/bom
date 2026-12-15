-- Remove legacy Sentinel database objects and clean up residual Sentinel rows.

DO $$ BEGIN
  IF to_regclass('audit_log') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_sentinel_mirror_audit_log ON audit_log';
  END IF;
END $$;

DROP FUNCTION IF EXISTS sentinel_mirror_audit_log() CASCADE;

DROP TABLE IF EXISTS sentinel_assets CASCADE;
DROP TABLE IF EXISTS sentinel_message_assets CASCADE;
DROP TABLE IF EXISTS sentinel_message_revisions CASCADE;
DROP TABLE IF EXISTS sentinel_messages CASCADE;
DROP TABLE IF EXISTS sentinel_events CASCADE;
DROP TABLE IF EXISTS sentinel_snapshots CASCADE;
DROP TABLE IF EXISTS sentinel_access_changes CASCADE;
DROP TABLE IF EXISTS sentinel_access_current CASCADE;
DROP TABLE IF EXISTS sentinel_emoji_assets CASCADE;
DROP TABLE IF EXISTS sentinel_restore_jobs CASCADE;
DROP TABLE IF EXISTS sentinel_restore_webhooks CASCADE;
DROP TABLE IF EXISTS sentinel_resource_map CASCADE;
DROP TABLE IF EXISTS sentinel_backfill_state CASCADE;
DROP TABLE IF EXISTS sentinel_source_health CASCADE;
DROP TABLE IF EXISTS sentinel_settings CASCADE;

DO $$
DECLARE r record;
BEGIN
  IF to_regclass('platform_events') IS NOT NULL THEN
    DELETE FROM platform_events WHERE category = 'sentinel' OR event_type LIKE 'sentinel.%';
  END IF;
  IF to_regclass('bom_ai_routes') IS NOT NULL THEN
    DELETE FROM bom_ai_routes WHERE feature = 'sentinel';
    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'bom_ai_routes'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%feature%'
    LOOP
      EXECUTE format('ALTER TABLE bom_ai_routes DROP CONSTRAINT %I', r.conname);
    END LOOP;
    ALTER TABLE bom_ai_routes ADD CONSTRAINT bom_ai_routes_feature_check CHECK (feature IN ('banter','wiki','aar'));
  END IF;
  IF to_regclass('bom_ai_usage_daily') IS NOT NULL THEN
    DELETE FROM bom_ai_usage_daily WHERE feature = 'sentinel';
  END IF;
  IF to_regclass('bom_ai_provider_events') IS NOT NULL THEN
    DELETE FROM bom_ai_provider_events WHERE feature = 'sentinel';
  END IF;
  IF to_regclass('dashboard_favorites') IS NOT NULL THEN
    DELETE FROM dashboard_favorites WHERE href LIKE '/dashboard/sentinel%' OR href LIKE '/dashboard/admin/sentinel%';
  END IF;
  IF to_regclass('dashboard_recents') IS NOT NULL THEN
    DELETE FROM dashboard_recents WHERE href LIKE '/dashboard/sentinel%' OR href LIKE '/dashboard/admin/sentinel%';
  END IF;
  IF to_regclass('dashboard_action_usage') IS NOT NULL THEN
    DELETE FROM dashboard_action_usage WHERE action_key = 'ask-sentinel';
  END IF;
  IF to_regclass('guild_intelligence_lexicon') IS NOT NULL THEN
    DELETE FROM guild_intelligence_lexicon WHERE scope = 'sentinel';
  END IF;
END $$;
