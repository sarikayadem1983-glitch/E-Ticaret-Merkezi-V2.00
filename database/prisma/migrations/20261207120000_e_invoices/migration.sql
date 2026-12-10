-- EFT-01/02: e-invoice integrator accounts (encrypted credentials) and e-invoices.
-- Additive only. Undo: down.sql. Tables/FKs from `prisma migrate diff`; CHECKs, partial uniques and grants by hand.

-- CreateTable
CREATE TABLE "e_invoice_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "mode" VARCHAR(10) NOT NULL DEFAULT 'test',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "credentials_ciphertext" BYTEA NOT NULL,
    "credentials_iv" BYTEA NOT NULL,
    "credentials_tag" BYTEA NOT NULL,
    "wrapped_dek" BYTEA NOT NULL,
    "dek_iv" BYTEA NOT NULL,
    "dek_tag" BYTEA NOT NULL,
    "kek_id" VARCHAR(32) NOT NULL,
    "credentials_hint" JSONB NOT NULL,
    "prefix_earsiv" CHAR(3),
    "prefix_efatura" CHAR(3),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "e_invoice_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "ettn" UUID NOT NULL,
    "profile" VARCHAR(20) NOT NULL,
    "kind" VARCHAR(10),
    "status" VARCHAR(20) NOT NULL DEFAULT 'draft',
    "issue_state" VARCHAR(20),
    "issue_attempts" INTEGER NOT NULL DEFAULT 0,
    "issue_started_at" TIMESTAMPTZ,
    "issue_finished_at" TIMESTAMPTZ,
    "issue_error" VARCHAR(500),
    "issue_mode" VARCHAR(10),
    "provider_invoice_id" VARCHAR(100),
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "net_total" DECIMAL(12,2) NOT NULL,
    "vat_total" DECIMAL(12,2) NOT NULL,
    "gross_total" DECIMAL(12,2) NOT NULL,
    "discount_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lines" JSONB NOT NULL,
    "note" VARCHAR(500),
    "created_by" UUID NOT NULL,
    "sent_at" TIMESTAMPTZ,
    "cancelled_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "e_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "e_invoice_accounts_tenant_id_company_id_idx" ON "e_invoice_accounts"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_accounts_tenant_id_id_key" ON "e_invoice_accounts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_accounts_tenant_id_company_id_id_key" ON "e_invoice_accounts"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE INDEX "e_invoices_tenant_id_company_id_created_at_idx" ON "e_invoices"("tenant_id", "company_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "e_invoices_tenant_id_issue_state_idx" ON "e_invoices"("tenant_id", "issue_state");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoices_tenant_id_id_key" ON "e_invoices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoices_tenant_id_ettn_key" ON "e_invoices"("tenant_id", "ettn");

-- AddForeignKey
ALTER TABLE "e_invoice_accounts" ADD CONSTRAINT "e_invoice_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_accounts" ADD CONSTRAINT "e_invoice_accounts_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_tenant_id_company_id_account_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "account_id") REFERENCES "e_invoice_accounts"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_tenant_id_company_id_order_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "order_id") REFERENCES "orders"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- SQL-only constraints ----------------------------------------------------------------
-- One active integrator account per company and provider.
CREATE UNIQUE INDEX "e_invoice_accounts_company_provider_active_key" ON "e_invoice_accounts"("tenant_id", "company_id", "provider") WHERE "deleted_at" IS NULL;
ALTER TABLE "e_invoice_accounts" ADD CONSTRAINT "e_invoice_accounts_provider_known" CHECK ("provider" IN ('trendyol-efaturam'));
ALTER TABLE "e_invoice_accounts" ADD CONSTRAINT "e_invoice_accounts_mode_known" CHECK ("mode" IN ('test', 'live'));
ALTER TABLE "e_invoice_accounts" ADD CONSTRAINT "e_invoice_accounts_prefix_valid" CHECK (
  ("prefix_earsiv" IS NULL OR "prefix_earsiv" ~ '^[A-Z0-9]{3}$') AND ("prefix_efatura" IS NULL OR "prefix_efatura" ~ '^[A-Z0-9]{3}$')
);

-- EFT-02: no double invoice. At most one not-cancelled invoice per order.
CREATE UNIQUE INDEX "e_invoices_order_live_key" ON "e_invoices"("tenant_id", "order_id") WHERE "status" <> 'cancelled';
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_status_known" CHECK ("status" IN ('draft', 'sent', 'cancelled'));
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_issue_state_known" CHECK ("issue_state" IS NULL OR "issue_state" IN ('sending', 'sent', 'test', 'failed', 'unknown'));
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_profile_known" CHECK ("profile" IN ('EARSIVFATURA', 'TICARIFATURA'));
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_kind_known" CHECK ("kind" IS NULL OR "kind" IN ('efatura', 'earsiv'));
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_issue_mode_known" CHECK ("issue_mode" IS NULL OR "issue_mode" IN ('test', 'live'));
-- A sent invoice was confirmed by the provider or the user and has a send time.
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_sent_valid" CHECK ("status" <> 'sent' OR ("issue_state" = 'sent' AND "sent_at" IS NOT NULL));
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_amounts_valid" CHECK (
  "net_total" >= 0 AND "vat_total" >= 0 AND "discount_total" >= 0 AND "net_total" + "vat_total" = "gross_total"
);
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_attempts_valid" CHECK ("issue_attempts" >= 0);

-- Application role privileges: invoices are legal records, never deleted by the app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "e_invoice_accounts", "e_invoices" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "e_invoice_accounts", "e_invoices" TO tm_app;
  END IF;
END $$;
