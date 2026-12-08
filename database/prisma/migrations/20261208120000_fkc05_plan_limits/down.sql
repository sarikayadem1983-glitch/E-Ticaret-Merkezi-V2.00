-- Run only in an approved rollback. Refuses (changes nothing) while any quota is held or
-- recorded: dropping it would forget what was billed.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "e_invoice_usage" WHERE "consumed" > 0)
     OR EXISTS (SELECT 1 FROM "e_invoices" WHERE "quota_period" IS NOT NULL) THEN
    RAISE EXCEPTION 'fkc05 down: invoice quota in use; resolve it first';
  END IF;
END $$;
DROP TABLE "e_invoice_usage";
ALTER TABLE "e_invoices" DROP CONSTRAINT "e_invoices_quota_period_valid";
ALTER TABLE "e_invoices" DROP COLUMN "quota_period";
ALTER TABLE "tenants" DROP COLUMN "limits_lock";
COMMIT;
