-- Channel questions rollback. Refuses to drop the table while it holds rows.
DO $$
BEGIN
  IF to_regclass('public.channel_questions') IS NOT NULL AND (SELECT count(*) FROM "channel_questions") > 0 THEN
    RAISE EXCEPTION 'channel_questions is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "channel_questions";
