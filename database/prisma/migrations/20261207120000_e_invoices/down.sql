-- Run only in an approved rollback. Refuses (changes nothing) while any e-invoice or
-- integrator account exists: invoices are legal records and must be exported first.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "e_invoices") OR EXISTS (SELECT 1 FROM "e_invoice_accounts") THEN
    RAISE EXCEPTION 'e_invoices/e_invoice_accounts not empty: export and remove rows first';
  END IF;
END $$;
DROP TABLE "e_invoices";
DROP TABLE "e_invoice_accounts";
COMMIT;
