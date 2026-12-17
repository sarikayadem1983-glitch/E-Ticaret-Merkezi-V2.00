-- AIE-03: rule based price automations (rule -> suggestion -> approval). Additive only. Undo: down.sql.

CREATE TABLE "automation_rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "stock_operator" VARCHAR(3) NOT NULL,
    "stock_threshold" INTEGER NOT NULL,
    "percent" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "last_evaluated_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "automation_rules_pkey" PRIMARY KEY ("id"),
    -- The list price is the base of every rule; a rule never writes it.
    CONSTRAINT "automation_rules_channel_not_list" CHECK ("channel" <> 'list'),
    CONSTRAINT "automation_rules_operator_known" CHECK ("stock_operator" IN ('lte', 'gte')),
    CONSTRAINT "automation_rules_threshold_range" CHECK ("stock_threshold" >= 0),
    CONSTRAINT "automation_rules_percent_range" CHECK ("percent" BETWEEN -50 AND 100)
);

CREATE TABLE "automation_suggestions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "list_amount" DECIMAL(12,2) NOT NULL,
    "current_amount" DECIMAL(12,2),
    "proposed_amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "stock_available" INTEGER NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,

    CONSTRAINT "automation_suggestions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "automation_suggestions_status_known"
      CHECK ("status" IN ('pending', 'applied', 'rejected', 'stale')),
    CONSTRAINT "automation_suggestions_amounts_positive"
      CHECK ("list_amount" > 0 AND "proposed_amount" > 0)
);

CREATE UNIQUE INDEX "automation_rules_tenant_id_id_key" ON "automation_rules"("tenant_id", "id");
CREATE UNIQUE INDEX "automation_rules_tenant_id_company_id_id_key"
    ON "automation_rules"("tenant_id", "company_id", "id");
CREATE INDEX "automation_suggestions_tenant_id_company_id_status_created_at_idx"
    ON "automation_suggestions"("tenant_id", "company_id", "status", "created_at");
-- One open suggestion per rule and variant.
CREATE UNIQUE INDEX "automation_suggestions_pending_key"
    ON "automation_suggestions"("tenant_id", "rule_id", "variant_id") WHERE "status" = 'pending';

ALTER TABLE "automation_rules"
    ADD CONSTRAINT "automation_rules_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_rules"
    ADD CONSTRAINT "automation_rules_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_suggestions"
    ADD CONSTRAINT "automation_suggestions_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_suggestions"
    ADD CONSTRAINT "automation_suggestions_tenant_id_company_id_rule_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "rule_id")
    REFERENCES "automation_rules"("tenant_id", "company_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "automation_suggestions"
    ADD CONSTRAINT "automation_suggestions_tenant_id_company_id_variant_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "variant_id")
    REFERENCES "product_variants"("tenant_id", "company_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules are switched off and suggestions are decided, never deleted, by the application.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "automation_rules", "automation_suggestions" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "automation_rules", "automation_suggestions" TO tm_app;
  END IF;
END $$;
