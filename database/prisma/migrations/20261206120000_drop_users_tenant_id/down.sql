-- Run only in an approved rollback, after deploying code that still has User.tenantId.
-- Restores users.tenant_id and its indexes. Values come from the phase 1 snapshot; users created
-- after phase 1 had NULL there, as they get now. Without the snapshot the migration guaranteed
-- every value was NULL, so NULL is the exact restore.
BEGIN;
ALTER TABLE "users" ADD COLUMN "tenant_id" UUID;
DO $$
BEGIN
  IF to_regclass('public._mig_snapshot_users') IS NOT NULL THEN
    EXECUTE 'UPDATE users u SET tenant_id = s.tenant_id FROM _mig_snapshot_users s WHERE s.id = u.id';
  END IF;
END $$;
CREATE INDEX "users_tenant_id_idx" ON "users"("tenant_id");
CREATE UNIQUE INDEX "users_tenant_id_id_key" ON "users"("tenant_id", "id");
COMMIT;
