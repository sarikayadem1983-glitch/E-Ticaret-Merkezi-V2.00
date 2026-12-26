-- Rollback: remove rule-engine link columns from automation_rules and title suffix columns from products.
-- Refuses to run while any linked automation_rule or product title_suffix exists.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "automation_rules" WHERE "source_rule_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'automation_rules contains source_rule_id rows; refusing rollback';
  END IF;
  IF EXISTS (SELECT 1 FROM "products" WHERE "title_suffix" IS NOT NULL) THEN
    RAISE EXCEPTION 'products contains title_suffix rows; refusing rollback';
  END IF;
END $$;

DROP INDEX IF EXISTS "automation_rules_source_rule_key";
DROP INDEX IF EXISTS "products_title_suffix_rule_idx";

ALTER TABLE "automation_rules"
  DROP CONSTRAINT IF EXISTS "automation_rules_tenant_id_source_rule_id_fkey",
  DROP CONSTRAINT IF EXISTS "automation_rules_stock_basis_known",
  DROP COLUMN IF EXISTS "source_rule_id",
  DROP COLUMN IF EXISTS "stock_basis";

ALTER TABLE "products"
  DROP CONSTRAINT IF EXISTS "products_tenant_id_title_suffix_rule_id_fkey",
  DROP CONSTRAINT IF EXISTS "products_title_suffix_valid",
  DROP COLUMN IF EXISTS "title_suffix",
  DROP COLUMN IF EXISTS "title_suffix_rule_id";
COMMIT;
