-- CMP-01: channel campaign / discount management with scheduled price change and automatic revert.
-- Additive only. Undo: down.sql.

CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'scheduled',
    "discount_type" VARCHAR(20) NOT NULL,
    "discount_value" DECIMAL(12, 2) NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID NOT NULL,
    "activated_at" TIMESTAMPTZ,
    "ended_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_channel_format"
    CHECK ("channel" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_status_valid"
    CHECK ("status" IN ('scheduled', 'active', 'ended', 'cancelled'));

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_discount_type_valid"
    CHECK ("discount_type" IN ('percentage', 'fixed_amount', 'fixed_price'));

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_discount_value_positive"
    CHECK ("discount_value" > 0);

ALTER TABLE "campaigns"
    ADD CONSTRAINT "campaigns_date_range_valid"
    CHECK ("ends_at" > "starts_at");

CREATE UNIQUE INDEX "campaigns_tenant_id_id_key"
    ON "campaigns"("tenant_id", "id");

CREATE INDEX "campaigns_tenant_id_company_id_status_starts_at_idx"
    ON "campaigns"("tenant_id", "company_id", "status", "starts_at");

CREATE INDEX "campaigns_tenant_id_status_ends_at_idx"
    ON "campaigns"("tenant_id", "status", "ends_at");

CREATE TABLE "campaign_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "original_amount" DECIMAL(12, 2) NOT NULL,
    "campaign_amount" DECIMAL(12, 2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "reverted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "campaign_items_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "campaign_items"
    ADD CONSTRAINT "campaign_items_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaign_items"
    ADD CONSTRAINT "campaign_items_tenant_id_campaign_id_fkey"
    FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "campaigns"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaign_items"
    ADD CONSTRAINT "campaign_items_tenant_id_variant_id_fkey"
    FOREIGN KEY ("tenant_id", "variant_id") REFERENCES "product_variants"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "campaign_items"
    ADD CONSTRAINT "campaign_items_amounts_valid"
    CHECK ("original_amount" >= 0.01 AND "campaign_amount" >= 0.01);

CREATE UNIQUE INDEX "campaign_items_tenant_id_campaign_id_variant_id_key"
    ON "campaign_items"("tenant_id", "campaign_id", "variant_id");

CREATE INDEX "campaign_items_tenant_id_variant_id_idx"
    ON "campaign_items"("tenant_id", "variant_id");

-- Application role privileges: campaign history is never hard-deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "campaigns" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "campaigns" TO tm_app;

    REVOKE ALL ON "campaign_items" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "campaign_items" TO tm_app;
  END IF;
END $$;
