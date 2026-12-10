-- Run only in an approved rollback; refuses to discard populated profit/desi data.
BEGIN;
LOCK TABLE "listing_cost_overrides", "category_commissions", "shipping_brackets", "cost_profiles", "product_variants" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "listing_cost_overrides")
     OR EXISTS (SELECT 1 FROM "category_commissions")
     OR EXISTS (SELECT 1 FROM "shipping_brackets")
     OR EXISTS (SELECT 1 FROM "cost_profiles")
     OR EXISTS (SELECT 1 FROM "product_variants" WHERE "desi" IS NOT NULL) THEN
    RAISE EXCEPTION 'Profit/desi records exist; restore a backup or preserve the records before rollback';
  END IF;
END $$;

DROP TABLE "listing_cost_overrides";
DROP TABLE "category_commissions";
DROP TABLE "shipping_brackets";
DROP TABLE "cost_profiles";

ALTER TABLE "product_variants"
  DROP CONSTRAINT "product_variants_desi_valid",
  DROP COLUMN "desi";
COMMIT;
