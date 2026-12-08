-- FKC-05: plan limits. Additive only. Undo: down.sql.
-- tenants.limits_lock: bumped before a company/user limit check (row lock serialises additions).
ALTER TABLE "tenants" ADD COLUMN "limits_lock" INTEGER NOT NULL DEFAULT 0;

-- e_invoices.quota_period: the month whose quota a live attempt holds (null = none).
ALTER TABLE "e_invoices" ADD COLUMN "quota_period" CHAR(7);
ALTER TABLE "e_invoices" ADD CONSTRAINT "e_invoices_quota_period_valid" CHECK ("quota_period" IS NULL OR "quota_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- CreateTable
CREATE TABLE "e_invoice_usage" (
    "tenant_id" UUID NOT NULL,
    "period" CHAR(7) NOT NULL,
    "consumed" INTEGER NOT NULL DEFAULT 0,
    "used" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "e_invoice_usage_pkey" PRIMARY KEY ("tenant_id","period")
);

-- AddForeignKey
ALTER TABLE "e_invoice_usage" ADD CONSTRAINT "e_invoice_usage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- consumed = reserved + used; neither may go negative.
ALTER TABLE "e_invoice_usage" ADD CONSTRAINT "e_invoice_usage_counts_valid" CHECK ("used" >= 0 AND "consumed" >= "used");
ALTER TABLE "e_invoice_usage" ADD CONSTRAINT "e_invoice_usage_period_valid" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- Application role privileges: usage is a billing record, never deleted by the app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "e_invoice_usage" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "e_invoice_usage" TO tm_app;
  END IF;
END $$;
