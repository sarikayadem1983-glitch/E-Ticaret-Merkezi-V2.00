-- Rollback: remove invoice hold constraint and columns from orders.
-- Refuses to run while any order carries invoice_hold_at.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "orders" WHERE "invoice_hold_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'orders contains invoice_hold_at rows; refusing rollback';
  END IF;
END $$;

ALTER TABLE "orders"
  DROP CONSTRAINT IF EXISTS "orders_invoice_hold_valid",
  DROP COLUMN IF EXISTS "invoice_hold_at",
  DROP COLUMN IF EXISTS "invoice_hold_note";
COMMIT;
