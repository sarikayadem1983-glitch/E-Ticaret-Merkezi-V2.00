-- CRM-01: customers derived from marketplace orders. Personal data (name, e-mail,
-- phone, addresses, invoice tax number) is stored ONLY encrypted (envelope, per
-- record DEK wrapped with the channel KEK). City/district stay readable.
ALTER TYPE "audit_action" ADD VALUE IF NOT EXISTS 'PII_READ';
ALTER TYPE "audit_action" ADD VALUE IF NOT EXISTS 'PII_ERASED';

CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "channel_account_id" UUID,
    "external_customer_id" VARCHAR(100),
    "city" VARCHAR(100),
    "district" VARCHAR(100),
    "pii_ciphertext" BYTEA,
    "pii_iv" BYTEA,
    "pii_tag" BYTEA,
    "pii_wrapped_dek" BYTEA,
    "pii_dek_iv" BYTEA,
    "pii_dek_tag" BYTEA,
    "pii_kek_id" VARCHAR(32),
    "anonymized_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customers_tenant_id_id_key" ON "customers"("tenant_id", "id");
CREATE UNIQUE INDEX "customers_tenant_id_company_id_id_key" ON "customers"("tenant_id", "company_id", "id");
CREATE UNIQUE INDEX "customers_account_external_key" ON "customers"("tenant_id", "channel_account_id", "external_customer_id")
  WHERE "external_customer_id" IS NOT NULL;
CREATE INDEX "customers_tenant_id_company_id_idx" ON "customers"("tenant_id", "company_id");

ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_channel_account_id_fkey" FOREIGN KEY ("tenant_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_account_company_channel_fkey" FOREIGN KEY ("tenant_id", "company_id", "channel", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "company_id", "channel", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- All encrypted parts together or none; an anonymized customer holds no personal data.
ALTER TABLE "customers" ADD CONSTRAINT "customers_pii_complete" CHECK (
  (num_nulls("pii_ciphertext", "pii_iv", "pii_tag", "pii_wrapped_dek", "pii_dek_iv", "pii_dek_tag", "pii_kek_id") IN (0, 7))
  AND ("anonymized_at" IS NULL OR ("pii_ciphertext" IS NULL AND "city" IS NULL AND "district" IS NULL))
);

ALTER TABLE "orders" ADD COLUMN "customer_id" UUID;
CREATE INDEX "orders_tenant_id_customer_id_idx" ON "orders"("tenant_id", "customer_id");
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_fkey" FOREIGN KEY ("tenant_id", "company_id", "customer_id") REFERENCES "customers"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "customers" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "customers" TO tm_app;
  END IF;
END $$;
