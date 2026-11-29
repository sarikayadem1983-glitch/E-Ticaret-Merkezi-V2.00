-- Run only in an approved rollback; refuses while customers exist. The two
-- audit_action values stay (Postgres cannot drop enum values; they are unused).
BEGIN;
LOCK TABLE "customers", "orders" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "customers") THEN
    RAISE EXCEPTION 'Customer records exist; restore a backup or preserve the records before rollback';
  END IF;
END $$;
ALTER TABLE "orders" DROP CONSTRAINT "orders_customer_fkey";
DROP INDEX "orders_tenant_id_customer_id_idx";
ALTER TABLE "orders" DROP COLUMN "customer_id";
DROP TABLE "customers";
COMMIT;
