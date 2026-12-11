-- Run only in an approved rollback; refuses if any credit note or cancel_reason exists.
BEGIN;
LOCK TABLE "e_invoices" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "e_invoices"
    WHERE "invoice_type" <> 'SATIS'
       OR "credit_note_of_id" IS NOT NULL
       OR "cancel_reason" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Credit note or cancellation reason records exist; preserve before rollback';
  END IF;
END $$;

DROP INDEX "e_invoices_credit_note_live_key";
DROP INDEX "e_invoices_order_live_key";
CREATE UNIQUE INDEX "e_invoices_order_live_key"
  ON "e_invoices"("tenant_id", "order_id")
  WHERE "status" <> 'cancelled';

ALTER TABLE "e_invoices"
  DROP CONSTRAINT "e_invoices_credit_note_consistent",
  DROP CONSTRAINT "e_invoices_type_known",
  DROP CONSTRAINT "e_invoices_credit_note_of_fkey";

DROP INDEX "e_invoices_tenant_id_company_id_id_key";

ALTER TABLE "e_invoices"
  DROP COLUMN "cancel_reason",
  DROP COLUMN "credit_note_of_id",
  DROP COLUMN "invoice_type";
COMMIT;
