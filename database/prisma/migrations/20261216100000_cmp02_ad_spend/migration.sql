-- CMP-02: ad spend imported from a file, linked to a campaign and/or a product variant.
-- Additive only. Undo: down.sql.

CREATE TABLE "ad_spends" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "spend_date" DATE NOT NULL,
    "campaign_id" UUID,
    "variant_id" UUID,
    "amount" DECIMAL(12, 2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "imported_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ad_spends_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_tenant_id_campaign_id_fkey"
    FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "campaigns"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_tenant_id_company_id_variant_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "variant_id") REFERENCES "product_variants"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_target_present"
    CHECK ("campaign_id" IS NOT NULL OR "variant_id" IS NOT NULL);

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_amount_valid"
    CHECK ("amount" >= 0);

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_channel_format"
    CHECK ("channel" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE "ad_spends"
    ADD CONSTRAINT "ad_spends_currency_valid"
    CHECK ("currency" IN ('TRY', 'USD', 'EUR'));

CREATE INDEX "ad_spends_tenant_id_company_id_spend_date_idx"
    ON "ad_spends"("tenant_id", "company_id", "spend_date");

-- One spend per day, channel, campaign and variant; NULL targets count as equal (PostgreSQL 15+).
CREATE UNIQUE INDEX "ad_spends_line_key"
    ON "ad_spends"("tenant_id", "company_id", "channel", "spend_date", "campaign_id", "variant_id")
    NULLS NOT DISTINCT;

-- Application role privileges: spend history is never hard-deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "ad_spends" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "ad_spends" TO tm_app;
  END IF;
END $$;
