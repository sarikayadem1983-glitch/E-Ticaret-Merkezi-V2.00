-- STL-01 rollback. Refuses to drop table if it holds live rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'settlement_items') THEN
    IF (SELECT count(*) FROM "settlement_items") > 0 THEN
      RAISE EXCEPTION 'settlement_items is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "settlement_items";
