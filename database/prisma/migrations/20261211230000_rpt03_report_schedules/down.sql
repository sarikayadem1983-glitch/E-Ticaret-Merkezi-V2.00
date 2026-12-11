-- RPT-03 rollback. Refuses to drop table if it holds live rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'report_schedules') THEN
    IF (SELECT count(*) FROM "report_schedules") > 0 THEN
      RAISE EXCEPTION 'report_schedules is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "report_schedules";
