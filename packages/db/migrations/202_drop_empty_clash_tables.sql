-- The Clash of Clans section is gone from the guild site. Recorded wars are kept if there are any.
DO $$
DECLARE t text; filled boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY['coc_wars','coc_clan'] LOOP
    CONTINUE WHEN to_regclass(t) IS NULL;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I)', t) INTO filled;
    IF NOT filled THEN EXECUTE format('DROP TABLE %I', t); END IF;
  END LOOP;
END $$;
