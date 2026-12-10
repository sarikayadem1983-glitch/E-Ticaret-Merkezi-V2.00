-- PRF-01 adım 2: product_variants.desi, cost_profiles, shipping_brackets,
-- category_commissions, listing_cost_overrides.
-- Additive only. Undo: down.sql.

-- 1. ProductVariant.desi (nullable; null = 0 desi)
ALTER TABLE "product_variants"
  ADD COLUMN "desi" DECIMAL(8,2);

ALTER TABLE "product_variants"
  ADD CONSTRAINT "product_variants_desi_valid"
  CHECK ("desi" IS NULL OR ("desi" >= 0 AND "desi" <= 999999.99));

-- 2. CostProfile
CREATE TABLE "cost_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "valid_from" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "commission_pct" DECIMAL(5,2) NOT NULL,
    "payment_commission_pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "transaction_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "low_amount_threshold" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "low_amount_surcharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "return_rate_pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "return_shipping_fee" DECIMAL(12,2),
    "penalty_rate_pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "penalty_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "packaging_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "storage_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "ad_share" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "cost_profiles_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "cost_profiles_tenant_id_company_id_channel_valid_from_idx"
  ON "cost_profiles"("tenant_id", "company_id", "channel", "valid_from" DESC);
CREATE UNIQUE INDEX "cost_profiles_tenant_id_id_key" ON "cost_profiles"("tenant_id", "id");
CREATE UNIQUE INDEX "cost_profiles_tenant_id_company_id_id_key" ON "cost_profiles"("tenant_id", "company_id", "id");
CREATE UNIQUE INDEX "cost_profiles_active_version_key"
  ON "cost_profiles"("tenant_id", "company_id", "channel", "valid_from") WHERE "deleted_at" IS NULL;

ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_tenant_id_company_id_fkey"
  FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_channel_valid"
  CHECK ("channel" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_currency_valid"
  CHECK ("currency" IN ('TRY', 'USD', 'EUR'));
ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_rates_valid"
  CHECK (
    "commission_pct" >= 0 AND "commission_pct" <= 100
    AND "payment_commission_pct" >= 0 AND "payment_commission_pct" <= 100
    AND "return_rate_pct" >= 0 AND "return_rate_pct" <= 100
    AND "penalty_rate_pct" >= 0 AND "penalty_rate_pct" <= 100
  );
ALTER TABLE "cost_profiles"
  ADD CONSTRAINT "cost_profiles_amounts_valid"
  CHECK (
    "transaction_fee" >= 0
    AND "low_amount_threshold" >= 0
    AND "low_amount_surcharge" >= 0
    AND ("return_shipping_fee" IS NULL OR "return_shipping_fee" >= 0)
    AND "penalty_fee" >= 0
    AND "packaging_fee" >= 0
    AND "storage_fee" >= 0
    AND "ad_share" >= 0
  );

-- 3. ShippingBracket
CREATE TABLE "shipping_brackets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "max_desi" DECIMAL(8,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_brackets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "shipping_brackets_tenant_id_profile_id_idx" ON "shipping_brackets"("tenant_id", "profile_id");
CREATE UNIQUE INDEX "shipping_brackets_tenant_id_profile_id_max_desi_key"
  ON "shipping_brackets"("tenant_id", "profile_id", "max_desi");

ALTER TABLE "shipping_brackets"
  ADD CONSTRAINT "shipping_brackets_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shipping_brackets"
  ADD CONSTRAINT "shipping_brackets_tenant_id_profile_id_fkey"
  FOREIGN KEY ("tenant_id", "profile_id") REFERENCES "cost_profiles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shipping_brackets"
  ADD CONSTRAINT "shipping_brackets_values_valid"
  CHECK ("max_desi" >= 0 AND "amount" >= 0);

-- 4. CategoryCommission
CREATE TABLE "category_commissions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "category_id" UUID NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "valid_from" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "category_commissions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "category_commissions_lookup_idx"
  ON "category_commissions"("tenant_id", "channel", "category_id", "valid_from" DESC);
CREATE UNIQUE INDEX "category_commissions_tenant_id_id_key" ON "category_commissions"("tenant_id", "id");
CREATE UNIQUE INDEX "category_commissions_active_key"
  ON "category_commissions"("tenant_id", "channel", "category_id", "valid_from") WHERE "deleted_at" IS NULL;

ALTER TABLE "category_commissions"
  ADD CONSTRAINT "category_commissions_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "category_commissions"
  ADD CONSTRAINT "category_commissions_tenant_id_category_id_fkey"
  FOREIGN KEY ("tenant_id", "category_id") REFERENCES "categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "category_commissions"
  ADD CONSTRAINT "category_commissions_channel_valid"
  CHECK ("channel" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "category_commissions"
  ADD CONSTRAINT "category_commissions_rate_valid"
  CHECK ("rate" >= 0 AND "rate" <= 100);
ALTER TABLE "category_commissions"
  ADD CONSTRAINT "category_commissions_dates_valid"
  CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");

-- 5. ListingCostOverride
CREATE TABLE "listing_cost_overrides" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "commission_pct" DECIMAL(5,2),
    "payment_commission_pct" DECIMAL(5,2),
    "transaction_fee" DECIMAL(12,2),
    "shipping" DECIMAL(12,2),
    "low_amount_surcharge" DECIMAL(12,2),
    "expected_return" DECIMAL(12,2),
    "expected_penalty" DECIMAL(12,2),
    "packaging" DECIMAL(12,2),
    "storage" DECIMAL(12,2),
    "ad_share" DECIMAL(12,2),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "listing_cost_overrides_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "listing_cost_overrides_tenant_id_company_id_variant_id_idx"
  ON "listing_cost_overrides"("tenant_id", "company_id", "variant_id");
CREATE UNIQUE INDEX "listing_cost_overrides_tenant_id_id_key" ON "listing_cost_overrides"("tenant_id", "id");
CREATE UNIQUE INDEX "listing_cost_overrides_active_key"
  ON "listing_cost_overrides"("tenant_id", "variant_id", "channel") WHERE "deleted_at" IS NULL;

ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_tenant_id_company_id_fkey"
  FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_tenant_id_company_id_variant_id_fkey"
  FOREIGN KEY ("tenant_id", "company_id", "variant_id") REFERENCES "product_variants"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_channel_valid"
  CHECK ("channel" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_currency_valid"
  CHECK ("currency" IN ('TRY', 'USD', 'EUR'));
ALTER TABLE "listing_cost_overrides"
  ADD CONSTRAINT "listing_cost_overrides_values_valid"
  CHECK (
    ("commission_pct" IS NULL OR ("commission_pct" >= 0 AND "commission_pct" <= 100))
    AND ("payment_commission_pct" IS NULL OR ("payment_commission_pct" >= 0 AND "payment_commission_pct" <= 100))
    AND ("transaction_fee" IS NULL OR "transaction_fee" >= 0)
    AND ("shipping" IS NULL OR "shipping" >= 0)
    AND ("low_amount_surcharge" IS NULL OR "low_amount_surcharge" >= 0)
    AND ("expected_return" IS NULL OR "expected_return" >= 0)
    AND ("expected_penalty" IS NULL OR "expected_penalty" >= 0)
    AND ("packaging" IS NULL OR "packaging" >= 0)
    AND ("storage" IS NULL OR "storage" >= 0)
    AND ("ad_share" IS NULL OR "ad_share" >= 0)
  );

-- Application role privileges
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "cost_profiles", "shipping_brackets", "category_commissions", "listing_cost_overrides" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "cost_profiles", "category_commissions", "listing_cost_overrides" TO tm_app;
    -- Shipping brackets are replaced atomically when a profile is edited.
    GRANT SELECT, INSERT, UPDATE, DELETE ON "shipping_brackets" TO tm_app;
  END IF;
END $$;
