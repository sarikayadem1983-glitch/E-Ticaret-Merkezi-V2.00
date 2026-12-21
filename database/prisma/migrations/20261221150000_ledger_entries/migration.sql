-- Ledger entries (manual income/expense lines of the pre-accounting page), including the
-- "İade dönen kargo bedeli" (return shipping cost) category.
-- Purely additive: one new table, no change to existing tables or data.

CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "type" VARCHAR(10) NOT NULL,
    "category" VARCHAR(20) NOT NULL DEFAULT 'GENERAL',
    "order_ref" VARCHAR(60),
    "amount" DECIMAL(12,2) NOT NULL,
    "created_by" UUID,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_entries_description_not_blank" CHECK (length(btrim("description")) > 0),
    CONSTRAINT "ledger_entries_type_valid" CHECK ("type" IN ('INCOME', 'EXPENSE')),
    CONSTRAINT "ledger_entries_category_valid" CHECK ("category" IN ('GENERAL', 'RETURN_SHIPPING')),
    -- Return shipping is a cost: it can only be an expense.
    CONSTRAINT "ledger_entries_return_shipping_is_expense" CHECK ("category" <> 'RETURN_SHIPPING' OR "type" = 'EXPENSE'),
    CONSTRAINT "ledger_entries_amount_positive" CHECK ("amount" > 0 AND "amount" < 100000000),
    CONSTRAINT "ledger_entries_order_ref_not_blank" CHECK ("order_ref" IS NULL OR length(btrim("order_ref")) > 0)
);

CREATE INDEX "ledger_entries_tenant_date_idx" ON "ledger_entries"("tenant_id", "entry_date" DESC) WHERE "deleted_at" IS NULL;

ALTER TABLE "ledger_entries"
    ADD CONSTRAINT "ledger_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "ledger_entries" FROM tm_app;
    -- Soft delete is an UPDATE; no hard DELETE for the app role.
    GRANT SELECT, INSERT, UPDATE ON "ledger_entries" TO tm_app;
  END IF;
END $$;
