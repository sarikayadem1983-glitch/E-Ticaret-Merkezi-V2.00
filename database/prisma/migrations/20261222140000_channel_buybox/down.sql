-- Channel buybox rollback. Refuses to drop the table while it holds rows.
DO $$
BEGIN
  IF to_regclass('public.channel_buybox') IS NOT NULL AND (SELECT count(*) FROM "channel_buybox") > 0 THEN
    RAISE EXCEPTION 'channel_buybox is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "channel_buybox";
