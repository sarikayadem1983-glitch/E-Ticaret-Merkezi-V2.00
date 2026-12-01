-- SHP-01 manual returns of any channel: order_returns (request, decision) and
-- order_return_items (lines, restocked units). Additive only. Undo: down.sql.
-- Generated with `prisma migrate diff`, CHECKs and grants by hand.

-- CreateTable
CREATE TABLE "order_returns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'requested',
    "reason" VARCHAR(30) NOT NULL,
    "note" VARCHAR(500),
    "restock" BOOLEAN,
    "decision_note" VARCHAR(500),
    "created_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "order_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_return_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "restocked_quantity" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_returns_tenant_id_order_id_idx" ON "order_returns"("tenant_id", "order_id");

-- CreateIndex
CREATE INDEX "order_returns_tenant_id_company_id_status_created_at_idx" ON "order_returns"("tenant_id", "company_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "order_returns_tenant_id_id_key" ON "order_returns"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "order_returns_tenant_id_company_id_id_key" ON "order_returns"("tenant_id", "company_id", "id");

-- CreateIndex
CREATE INDEX "order_return_items_tenant_id_order_item_id_idx" ON "order_return_items"("tenant_id", "order_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_return_items_tenant_id_return_id_order_item_id_key" ON "order_return_items"("tenant_id", "return_id", "order_item_id");

-- AddForeignKey
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_tenant_id_company_id_order_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "order_id") REFERENCES "orders"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_return_items" ADD CONSTRAINT "order_return_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_return_items" ADD CONSTRAINT "order_return_items_tenant_id_company_id_return_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "return_id") REFERENCES "order_returns"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_return_items" ADD CONSTRAINT "order_return_items_tenant_id_company_id_order_item_id_fkey" FOREIGN KEY ("tenant_id", "company_id", "order_item_id") REFERENCES "order_items"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- SQL-only CHECKs ------------------------------------------------------------------
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_status_known" CHECK ("status" IN ('requested', 'approved', 'rejected'));
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_reason_known" CHECK ("reason" IN ('damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other'));
-- A decision has who and when; restock is set exactly on approval.
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_decision_valid" CHECK (
  ("status" = 'requested' AND "decided_by" IS NULL AND "decided_at" IS NULL AND "restock" IS NULL)
  OR ("status" = 'approved' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "restock" IS NOT NULL)
  OR ("status" = 'rejected' AND "decided_by" IS NOT NULL AND "decided_at" IS NOT NULL AND "restock" IS NULL)
);
ALTER TABLE "order_return_items" ADD CONSTRAINT "order_return_items_quantity_valid" CHECK ("quantity" > 0 AND "restocked_quantity" BETWEEN 0 AND "quantity");

-- Application role privileges: returns are kept, never deleted by the app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "order_returns", "order_return_items" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "order_returns", "order_return_items" TO tm_app;
  END IF;
END $$;
