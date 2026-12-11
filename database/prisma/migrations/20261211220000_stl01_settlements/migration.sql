-- STL-01: marketplace financial settlement / payout items linked to orders.
-- Additive only. Undo: down.sql.

CREATE TABLE "settlement_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "channel_account_id" UUID,
    "external_settlement_id" VARCHAR(120) NOT NULL,
    "external_order_no" VARCHAR(100),
    "order_id" UUID,
    "transaction_type" VARCHAR(30) NOT NULL,
    "gross_amount" DECIMAL(12, 2) NOT NULL,
    "commission_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    "deduction_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
    "net_amount" DECIMAL(12, 2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "settled_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "settlement_items_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_tenant_id_channel_account_id_fkey"
    FOREIGN KEY ("tenant_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_tenant_id_company_id_order_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "order_id") REFERENCES "orders"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_channel_valid"
    CHECK ("channel" IN ('trendyol', 'hepsiburada'));

ALTER TABLE "settlement_items"
    ADD CONSTRAINT "settlement_items_transaction_type_valid"
    CHECK ("transaction_type" IN ('sale', 'return', 'commission', 'shipping', 'deduction', 'other'));

CREATE UNIQUE INDEX "settlement_items_tenant_id_channel_external_settlement_id_key"
    ON "settlement_items"("tenant_id", "channel", "external_settlement_id");

CREATE INDEX "settlement_items_tenant_id_company_id_channel_settled_at_idx"
    ON "settlement_items"("tenant_id", "company_id", "channel", "settled_at" DESC);

CREATE INDEX "settlement_items_tenant_id_order_id_idx"
    ON "settlement_items"("tenant_id", "order_id");

-- Application role privileges: settlement/finance records are never hard-deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "settlement_items" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "settlement_items" TO tm_app;
  END IF;
END $$;
