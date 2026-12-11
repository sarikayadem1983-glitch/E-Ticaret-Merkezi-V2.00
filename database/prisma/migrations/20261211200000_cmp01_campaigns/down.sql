-- CMP-01 rollback. Refuses to drop tables if they hold live rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'campaign_items') THEN
    IF (SELECT count(*) FROM "campaign_items") > 0 THEN
      RAISE EXCEPTION 'campaign_items is not empty; refusing rollback';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'campaigns') THEN
    IF (SELECT count(*) FROM "campaigns") > 0 THEN
      RAISE EXCEPTION 'campaigns is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "campaign_items";
DROP TABLE IF EXISTS "campaigns";
