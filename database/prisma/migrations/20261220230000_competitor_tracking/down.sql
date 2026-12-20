-- Competitor tracking rollback. Refuses to drop tables that hold rows the owner entered.
DO $$
BEGIN
  IF to_regclass('public.competitor_snapshots') IS NOT NULL AND (SELECT count(*) FROM "competitor_snapshots") > 0 THEN
    RAISE EXCEPTION 'competitor_snapshots is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.competitors') IS NOT NULL AND (SELECT count(*) FROM "competitors") > 0 THEN
    RAISE EXCEPTION 'competitors is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "competitor_snapshots";
DROP TABLE IF EXISTS "competitors";
