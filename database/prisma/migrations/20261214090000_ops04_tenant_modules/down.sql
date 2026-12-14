-- OPS-04 stage 2 rollback. Refuses to drop live portal settings.
DO $$
BEGIN
  IF to_regclass('public.tenant_modules') IS NOT NULL AND (SELECT count(*) FROM "tenant_modules") > 0 THEN
    RAISE EXCEPTION 'tenant_modules is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "tenant_modules";
