-- Channel buybox: marketplace Buybox status synced read-only from channels.
-- Purely additive: one new table, no change to existing tables or data.

CREATE TABLE "channel_buybox" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel_account_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "variant_id" UUID NOT NULL,
    "barcode" VARCHAR(100) NOT NULL,
    "buybox_order" INTEGER,
    "buybox_price" DECIMAL(12,2),
    "second_price" DECIMAL(12,2),
    "third_price" DECIMAL(12,2),
    "has_multiple_seller" BOOLEAN,
    "checked_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_buybox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "channel_buybox_order_positive" CHECK ("buybox_order" IS NULL OR "buybox_order" > 0),
    CONSTRAINT "channel_buybox_price_positive" CHECK ("buybox_price" IS NULL OR "buybox_price" > 0),
    CONSTRAINT "channel_buybox_second_price_positive" CHECK ("second_price" IS NULL OR "second_price" > 0),
    CONSTRAINT "channel_buybox_third_price_positive" CHECK ("third_price" IS NULL OR "third_price" > 0)
);

CREATE UNIQUE INDEX "channel_buybox_tenant_id_channel_account_id_variant_id_key"
    ON "channel_buybox"("tenant_id", "channel_account_id", "variant_id");

CREATE INDEX "channel_buybox_tenant_id_company_id_buybox_order_idx"
    ON "channel_buybox"("tenant_id", "company_id", "buybox_order");

ALTER TABLE "channel_buybox"
    ADD CONSTRAINT "channel_buybox_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "channel_buybox"
    ADD CONSTRAINT "channel_buybox_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "channel_buybox"
    ADD CONSTRAINT "channel_buybox_tenant_id_company_id_channel_account_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "channel_buybox"
    ADD CONSTRAINT "channel_buybox_tenant_id_company_id_variant_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "variant_id") REFERENCES "product_variants"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "channel_buybox" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "channel_buybox" TO tm_app;
  END IF;
END $$;
