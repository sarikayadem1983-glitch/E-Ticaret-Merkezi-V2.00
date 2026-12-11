-- AIU-01: AI product title/description/keyword suggestions with approval gate & tenant usage quota.
-- Additive only. Undo: down.sql.

CREATE TABLE "ai_product_suggestions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "suggested_title" VARCHAR(250) NOT NULL,
    "suggested_description" TEXT NOT NULL,
    "suggested_keywords" JSONB NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "estimated_cost_kurus" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "applied_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_product_suggestions_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ai_product_suggestions"
    ADD CONSTRAINT "ai_product_suggestions_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_product_suggestions"
    ADD CONSTRAINT "ai_product_suggestions_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_product_suggestions"
    ADD CONSTRAINT "ai_product_suggestions_tenant_id_company_id_product_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "product_id") REFERENCES "products"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_product_suggestions"
    ADD CONSTRAINT "ai_product_suggestions_status_valid"
    CHECK ("status" IN ('pending', 'applied', 'rejected'));

ALTER TABLE "ai_product_suggestions"
    ADD CONSTRAINT "ai_product_suggestions_tokens_non_negative"
    CHECK ("prompt_tokens" >= 0 AND "completion_tokens" >= 0 AND "estimated_cost_kurus" >= 0);

CREATE INDEX "ai_product_suggestions_tenant_id_company_id_product_id_created_at_idx"
    ON "ai_product_suggestions"("tenant_id", "company_id", "product_id", "created_at" DESC);

CREATE TABLE "ai_usage_ledger" (
    "tenant_id" UUID NOT NULL,
    "period" CHAR(7) NOT NULL,
    "requests_count" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "total_cost_kurus" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_usage_ledger_pkey" PRIMARY KEY ("tenant_id", "period")
);

ALTER TABLE "ai_usage_ledger"
    ADD CONSTRAINT "ai_usage_ledger_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_usage_ledger"
    ADD CONSTRAINT "ai_usage_ledger_period_format"
    CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

ALTER TABLE "ai_usage_ledger"
    ADD CONSTRAINT "ai_usage_ledger_counts_non_negative"
    CHECK ("requests_count" >= 0 AND "total_tokens" >= 0 AND "total_cost_kurus" >= 0);

-- Application role privileges: AI suggestion and quota logs are never hard-deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "ai_product_suggestions" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "ai_product_suggestions" TO tm_app;

    REVOKE ALL ON "ai_usage_ledger" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "ai_usage_ledger" TO tm_app;
  END IF;
END $$;
