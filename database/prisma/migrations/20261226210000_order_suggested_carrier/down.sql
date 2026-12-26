-- Rollback: remove suggested carrier constraint and columns from orders.
-- Refuses to run while any order carries suggested_carrier or suggested_carrier_note.
BEGIN;
-- Before the check: a suggestion committed in between would be dropped unseen.
LOCK TABLE "orders" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "orders"
    WHERE "suggested_carrier" IS NOT NULL OR "suggested_carrier_note" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'orders contains suggested_carrier rows; refusing rollback';
  END IF;
END $$;

ALTER TABLE "orders"
  DROP CONSTRAINT IF EXISTS "orders_suggested_carrier_valid",
  DROP COLUMN IF EXISTS "suggested_carrier",
  DROP COLUMN IF EXISTS "suggested_carrier_note";
COMMIT;
