-- Run only in an approved rollback, after deploying code that still has User.tenantId.
-- Restores users.tenant_id and its indexes; values come from the phase 1 snapshot. Users created
-- after phase 1 had NULL there, as they get now. Stops (changes nothing) without the snapshot.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public._mig_snapshot_users') IS NULL THEN
    RAISE EXCEPTION 'USR-18 down durdu: _mig_snapshot_users yok';
  END IF;
END $$;
ALTER TABLE "users" ADD COLUMN "tenant_id" UUID;
UPDATE "users" u SET "tenant_id" = s."tenant_id" FROM "_mig_snapshot_users" s WHERE s."id" = u."id";
CREATE INDEX "users_tenant_id_idx" ON "users"("tenant_id");
CREATE UNIQUE INDEX "users_tenant_id_id_key" ON "users"("tenant_id", "id");
COMMIT;
