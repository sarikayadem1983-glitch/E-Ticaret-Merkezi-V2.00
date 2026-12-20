-- Competitor tracking (manual entry): a watched competitor listing and its price/stock snapshots.
-- Purely additive: two new tables, no change to existing tables or data.

CREATE TABLE "competitors" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "store" VARCHAR(120) NOT NULL,
    "url" VARCHAR(500),
    "created_by" UUID,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitors_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "competitors_name_not_blank" CHECK (length(btrim("name")) > 0),
    CONSTRAINT "competitors_store_not_blank" CHECK (length(btrim("store")) > 0),
    CONSTRAINT "competitors_url_http" CHECK ("url" IS NULL OR "url" ~* '^https?://')
);

CREATE TABLE "competitor_snapshots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "competitor_id" UUID NOT NULL,
    "captured_at" TIMESTAMPTZ NOT NULL,
    "price" DECIMAL(12,2),
    "stock_qty" INTEGER,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "competitor_snapshots_price_nonneg" CHECK ("price" IS NULL OR "price" >= 0),
    CONSTRAINT "competitor_snapshots_stock_nonneg" CHECK ("stock_qty" IS NULL OR "stock_qty" >= 0),
    CONSTRAINT "competitor_snapshots_has_value" CHECK ("price" IS NOT NULL OR "stock_qty" IS NOT NULL)
);

CREATE UNIQUE INDEX "competitors_tenant_id_id_key" ON "competitors"("tenant_id", "id");
CREATE INDEX "competitors_tenant_active_idx" ON "competitors"("tenant_id", "created_at" DESC) WHERE "deleted_at" IS NULL;
CREATE INDEX "competitor_snapshots_series_idx" ON "competitor_snapshots"("tenant_id", "competitor_id", "captured_at" DESC);

ALTER TABLE "competitors"
    ADD CONSTRAINT "competitors_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "competitor_snapshots"
    ADD CONSTRAINT "competitor_snapshots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "competitor_snapshots_competitor_fkey" FOREIGN KEY ("tenant_id", "competitor_id")
      REFERENCES "competitors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "competitors", "competitor_snapshots" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "competitors" TO tm_app;
    -- Snapshots are a history: append-only.
    GRANT SELECT, INSERT ON "competitor_snapshots" TO tm_app;
  END IF;
END $$;
