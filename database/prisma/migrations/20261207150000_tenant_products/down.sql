-- Run only in an approved rollback. Refuses (changes nothing) while any tenant holds a
-- FaturaKes Cloud plan or has PazarVision turned off: dropping the columns would silently
-- grant or revoke products.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tenants" WHERE "faturakes_plan" IS NOT NULL OR NOT "pazarvision_enabled") THEN
    RAISE EXCEPTION 'tenant_products down: product entitlements in use; resolve them first';
  END IF;
END $$;
ALTER TABLE "tenants" DROP COLUMN "faturakes_plan";
ALTER TABLE "tenants" DROP COLUMN "pazarvision_enabled";
COMMIT;