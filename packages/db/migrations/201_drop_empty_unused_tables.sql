-- Tables of features that are gone (game hubs, Clash tools, old wiki and recruitment tools, channel layouts).
-- No code reads or writes them. A table that still has rows is kept, and so is everything it links to.
DO $$
DECLARE
  names text[] := ARRAY[
    'wosb_knowledge_records','wosb_sources','wosb_corrections','wosb_question_feedback','wosb_snapshot_seeds','wiki_article_notes',
    'ship_build_revisions','ship_builds','feedback_release_items','feedback_releases',
    'recruitment_trial_feedback','recruitment_trial_votes','recruitment_trial_scorecards',
    'game_hub_settings','game_hub_records','game_hub_links','game_hub_link_codes','game_hub_snapshots','game_hub_history',
    'game_hub_jobs','game_hub_notices','game_hub_nonces','game_hub_reservations',
    'clash_village_imports','clash_tool_comments','clash_tool_ratings','clash_tool_enrollments','clash_tool_documents',
    'channel_permission_batches','channel_permission_presets','channel_layout_runs','channel_layout_backups','channel_layout_restores',
    'dashboard_saved_views','music_session_votes','music_session_suggestions','pb_player_ign_links'];
  t text; filled boolean; kept text[] := '{}';
BEGIN
  -- Tables that link to others come first in the list, so a plain DROP is enough.
  FOREACH t IN ARRAY names LOOP
    CONTINUE WHEN to_regclass(t) IS NULL;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I)', t) INTO filled;
    IF filled OR EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid=to_regclass(t) AND conrelid<>confrelid) THEN
      kept := kept || t;
    ELSE
      EXECUTE format('DROP TABLE %I', t);
    END IF;
  END LOOP;
  IF cardinality(kept) > 0 THEN RAISE NOTICE 'Unused tables kept because they have rows: %', array_to_string(kept, ', '); END IF;
END $$;
