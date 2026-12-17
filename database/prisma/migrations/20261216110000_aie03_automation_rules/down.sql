-- AIE-03 rollback. Refuses to drop tables that hold live rows.
DO $$
BEGIN
  IF to_regclass('public.automation_suggestions') IS NOT NULL AND (SELECT count(*) FROM "automation_suggestions") > 0 THEN
    RAISE EXCEPTION 'automation_suggestions is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.automation_rules') IS NOT NULL AND (SELECT count(*) FROM "automation_rules") > 0 THEN
    RAISE EXCEPTION 'automation_rules is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "automation_suggestions";
DROP TABLE IF EXISTS "automation_rules";
