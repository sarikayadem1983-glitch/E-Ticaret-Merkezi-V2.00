-- Catalog rule actions: link automation_rules to rule_engine_rules with ATP stock basis,
-- and add reversible title_suffix columns to products. Additive only. Undo: down.sql.

ALTER TABLE "automation_rules"
  ADD COLUMN "source_rule_id" UUID,
  ADD COLUMN "stock_basis" VARCHAR(10) NOT NULL DEFAULT 'sellable';

ALTER TABLE "automation_rules"
  ADD CONSTRAINT "automation_rules_stock_basis_known"
    CHECK ("stock_basis" IN ('sellable', 'atp')),
  ADD CONSTRAINT "automation_rules_tenant_id_source_rule_id_fkey"
    FOREIGN KEY ("tenant_id", "source_rule_id")
    REFERENCES "rule_engine_rules"("tenant_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "automation_rules_source_rule_key"
  ON "automation_rules"("tenant_id", "company_id", "source_rule_id", "channel")
  WHERE "source_rule_id" IS NOT NULL;

ALTER TABLE "products"
  ADD COLUMN "title_suffix" VARCHAR(40),
  ADD COLUMN "title_suffix_rule_id" UUID;

ALTER TABLE "products"
  ADD CONSTRAINT "products_title_suffix_valid"
    CHECK (
      ("title_suffix" IS NULL AND "title_suffix_rule_id" IS NULL)
      OR (
        "title_suffix" IS NOT NULL
        AND "title_suffix_rule_id" IS NOT NULL
        AND btrim("title_suffix") = "title_suffix"
        AND length("title_suffix") > 0
        AND "title_suffix" !~ '^\s|\s$'
      )
    ),
  ADD CONSTRAINT "products_tenant_id_title_suffix_rule_id_fkey"
    FOREIGN KEY ("tenant_id", "title_suffix_rule_id")
    REFERENCES "rule_engine_rules"("tenant_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "products_title_suffix_rule_idx"
  ON "products"("tenant_id", "title_suffix_rule_id")
  WHERE "title_suffix_rule_id" IS NOT NULL;
