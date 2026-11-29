-- Run only in an approved rollback; refuses to discard stored cargo tracking data.
BEGIN;
LOCK TABLE "orders" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "orders" WHERE "tracking_no" IS NOT NULL OR "cargo_provider" IS NOT NULL
    OR "tracking_url" IS NOT NULL) THEN
    RAISE EXCEPTION 'Cargo tracking records exist; restore a backup or preserve the records before rollback';
  END IF;
END $$;
ALTER TABLE "orders" DROP CONSTRAINT "orders_cargo_valid",
  DROP COLUMN "cargo_provider", DROP COLUMN "tracking_no", DROP COLUMN "tracking_url";
COMMIT;
