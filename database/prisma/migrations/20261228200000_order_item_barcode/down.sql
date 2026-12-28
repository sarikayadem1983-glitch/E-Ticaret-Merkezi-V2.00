-- Rollback: remove barcode constraint and column from order_items, and revoke pack_session_items DELETE grant.
-- Refuses to run while any order item carries a barcode.
BEGIN;
-- Before the check: a barcode committed in between would be dropped unseen.
LOCK TABLE "order_items" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "order_items"
    WHERE "barcode" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'order_items contains barcode rows; refusing rollback';
  END IF;
END $$;

ALTER TABLE "order_items"
  DROP CONSTRAINT IF EXISTS "order_items_barcode_not_blank",
  DROP COLUMN IF EXISTS "barcode";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE DELETE ON "pack_session_items" FROM tm_app;
  END IF;
END $$;
COMMIT;
