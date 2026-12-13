-- OPS-04 stage 1 rollback. Refuses to drop tables that hold live rows.
DO $$
BEGIN
  IF to_regclass('public.platform_admins') IS NOT NULL AND (SELECT count(*) FROM "platform_admins") > 0 THEN
    RAISE EXCEPTION 'platform_admins is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.platform_audit_logs') IS NOT NULL AND (SELECT count(*) FROM "platform_audit_logs") > 0 THEN
    RAISE EXCEPTION 'platform_audit_logs is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "platform_audit_logs";
DROP TABLE IF EXISTS "platform_admins";
DROP FUNCTION IF EXISTS "platform_audit_logs_immutable"();
