-- CRM-03: suppliers, purchase orders, goods receipts. Additive; widens one stock CHECK. Undo: down.sql.

CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "tax_number" VARCHAR(20),
    "email" VARCHAR(254),
    "phone" VARCHAR(30),
    "note" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "suppliers_name_not_blank" CHECK (length(btrim("name")) > 0)
);

CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ordered',
    "note" VARCHAR(500),
    "expected_at" DATE,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_orders_status_known" CHECK ("status" IN ('ordered', 'partially_received', 'received', 'cancelled'))
);

CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "received_quantity" INTEGER NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(14,2),
    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_order_lines_quantities" CHECK ("quantity" > 0 AND "received_quantity" >= 0 AND "received_quantity" <= "quantity"),
    CONSTRAINT "purchase_order_lines_cost" CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0)
);

CREATE TABLE "purchase_receipts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "receipt_key" UUID NOT NULL,
    "lines" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "suppliers_tenant_id_company_id_id_key" ON "suppliers"("tenant_id", "company_id", "id");
CREATE INDEX "suppliers_tenant_id_company_id_name_idx" ON "suppliers"("tenant_id", "company_id", "name");
CREATE UNIQUE INDEX "purchase_orders_tenant_id_company_id_id_key" ON "purchase_orders"("tenant_id", "company_id", "id");
CREATE UNIQUE INDEX "purchase_orders_tenant_id_id_key" ON "purchase_orders"("tenant_id", "id");
CREATE UNIQUE INDEX "purchase_orders_tenant_id_company_id_number_key" ON "purchase_orders"("tenant_id", "company_id", "number");
CREATE INDEX "purchase_orders_tenant_id_created_at_idx" ON "purchase_orders"("tenant_id", "created_at");
CREATE UNIQUE INDEX "purchase_order_lines_tenant_id_order_id_variant_id_key" ON "purchase_order_lines"("tenant_id", "order_id", "variant_id");
CREATE UNIQUE INDEX "purchase_receipts_tenant_id_order_id_receipt_key_key" ON "purchase_receipts"("tenant_id", "order_id", "receipt_key");

ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_company_id_supplier_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "supplier_id") REFERENCES "suppliers"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_company_id_warehouse_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "warehouse_id") REFERENCES "warehouses"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_tenant_id_company_id_order_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "order_id") REFERENCES "purchase_orders"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_tenant_id_company_id_variant_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "variant_id") REFERENCES "product_variants"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_reference_type_known";
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reference_type_known" CHECK ("reference_type" IS NULL OR "reference_type" IN ('order', 'order_item', 'sync_job', 'transfer', 'manual', 'purchase_receipt'));

-- Application role privileges: no hard delete by tm_app; receipts are never changed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "suppliers", "purchase_orders", "purchase_order_lines", "purchase_receipts" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "suppliers", "purchase_orders", "purchase_order_lines" TO tm_app;
    GRANT SELECT, INSERT ON "purchase_receipts" TO tm_app;
  END IF;
END $$;
