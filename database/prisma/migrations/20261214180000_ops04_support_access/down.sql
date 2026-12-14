-- OPS-04 stage 5 rollback. Refuses to drop the history of who was given access.
-- One transaction: a refusal also cancels the statements after it.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.support_access_grants') IS NOT NULL
     AND EXISTS (SELECT 1 FROM "support_access_grants") THEN
    RAISE EXCEPTION 'support access grants exist; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "support_access_grants";
COMMIT;
