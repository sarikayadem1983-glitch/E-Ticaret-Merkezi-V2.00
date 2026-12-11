-- AIU-01 rollback. Refuses to drop tables if they hold live rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ai_product_suggestions') THEN
    IF (SELECT count(*) FROM "ai_product_suggestions") > 0 THEN
      RAISE EXCEPTION 'ai_product_suggestions is not empty; refusing rollback';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ai_usage_ledger') THEN
    IF (SELECT count(*) FROM "ai_usage_ledger") > 0 THEN
      RAISE EXCEPTION 'ai_usage_ledger is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "ai_product_suggestions";
DROP TABLE IF EXISTS "ai_usage_ledger";
