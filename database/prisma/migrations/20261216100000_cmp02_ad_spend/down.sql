-- CMP-02 rollback. Refuses to drop the table if it holds rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ad_spends') THEN
    IF (SELECT count(*) FROM "ad_spends") > 0 THEN
      RAISE EXCEPTION 'ad_spends is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "ad_spends";
