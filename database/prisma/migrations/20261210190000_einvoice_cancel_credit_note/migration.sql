-- EFT-03: e-invoice cancellation reason and credit note (iade faturası) support.
-- Additive only. Undo: down.sql.

ALTER TABLE "e_invoices"
  ADD COLUMN "invoice_type" VARCHAR(10) NOT NULL DEFAULT 'SATIS',
  ADD COLUMN "credit_note_of_id" UUID,
  ADD COLUMN "cancel_reason" VARCHAR(300);

CREATE UNIQUE INDEX "e_invoices_tenant_id_company_id_id_key"
  ON "e_invoices"("tenant_id", "company_id", "id");

ALTER TABLE "e_invoices"
  ADD CONSTRAINT "e_invoices_credit_note_of_fkey"
  FOREIGN KEY ("tenant_id", "company_id", "credit_note_of_id")
  REFERENCES "e_invoices"("tenant_id", "company_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "e_invoices"
  ADD CONSTRAINT "e_invoices_type_known"
  CHECK ("invoice_type" IN ('SATIS', 'IADE'));

ALTER TABLE "e_invoices"
  ADD CONSTRAINT "e_invoices_credit_note_consistent"
  CHECK (
    ("invoice_type" = 'SATIS' AND "credit_note_of_id" IS NULL)
    OR
    ("invoice_type" = 'IADE' AND "credit_note_of_id" IS NOT NULL AND "credit_note_of_id" <> "id")
  );

-- Restrict order live uniqueness to SATIS invoices so an order can also have one live IADE credit note.
DROP INDEX "e_invoices_order_live_key";
CREATE UNIQUE INDEX "e_invoices_order_live_key"
  ON "e_invoices"("tenant_id", "order_id")
  WHERE "status" <> 'cancelled' AND "invoice_type" = 'SATIS';

-- At most one not-cancelled credit note per original invoice.
CREATE UNIQUE INDEX "e_invoices_credit_note_live_key"
  ON "e_invoices"("tenant_id", "credit_note_of_id")
  WHERE "credit_note_of_id" IS NOT NULL AND "status" <> 'cancelled';
