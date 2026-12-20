-- PH2-01: order economics, SLA/exception, packing and rule-engine storage. Additive only.
-- Existing columns and flows are untouched; every new column is nullable or has a default. Undo: down.sql.
-- Note: automation_rules (AIE-03, price suggestions) already exists, so the rule engine uses rule_engine_*.

ALTER TABLE "orders"
    ADD COLUMN "sla_deadline" TIMESTAMPTZ,
    ADD COLUMN "packaging_cost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN "estimated_return_cost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN "acos_cost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    -- Null until OrderEconomicsService has calculated the order (0 would read as break-even).
    ADD COLUMN "net_profit" DECIMAL(12,2),
    ADD COLUMN "profit_margin" DECIMAL(8,2),
    ADD COLUMN "exception_type" VARCHAR(20),
    ADD COLUMN "exception_note" TEXT,
    ADD COLUMN "pack_status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "label_printed" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "label_printed_at" TIMESTAMPTZ,
    ADD COLUMN "invoice_created" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "invoice_created_at" TIMESTAMPTZ;

ALTER TABLE "orders"
    ADD CONSTRAINT "orders_costs_not_negative"
      CHECK ("packaging_cost" >= 0 AND "estimated_return_cost" >= 0 AND "acos_cost" >= 0),
    ADD CONSTRAINT "orders_exception_type_known"
      CHECK ("exception_type" IS NULL OR "exception_type" IN ('SLA_CRITICAL', 'LOSS_ORDER', 'MISSING_ADDRESS', 'STOCK_CONFLICT')),
    ADD CONSTRAINT "orders_exception_note_length" CHECK ("exception_note" IS NULL OR char_length("exception_note") <= 500),
    ADD CONSTRAINT "orders_pack_status_known" CHECK ("pack_status" IN ('PENDING', 'IN_QUEUE', 'PACKING', 'PACKED'));

CREATE INDEX "orders_tenant_id_exception_type_idx" ON "orders"("tenant_id", "exception_type") WHERE "exception_type" IS NOT NULL;
CREATE INDEX "orders_tenant_id_sla_deadline_idx" ON "orders"("tenant_id", "sla_deadline") WHERE "sla_deadline" IS NOT NULL;
CREATE INDEX "orders_tenant_id_pack_status_idx" ON "orders"("tenant_id", "pack_status") WHERE "pack_status" <> 'PENDING';

-- Stock stays in stock_levels (on_hand, reserved) and stock_reservations; only the new per-variant knobs are added.
ALTER TABLE "product_variants"
    ADD COLUMN "safety_stock" INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN "default_packaging_cost" DECIMAL(10,2) NOT NULL DEFAULT 18,
    ADD COLUMN "estimated_return_rate" DECIMAL(5,2) NOT NULL DEFAULT 3.5;
ALTER TABLE "product_variants"
    ADD CONSTRAINT "product_variants_safety_stock_range" CHECK ("safety_stock" BETWEEN 0 AND 1000000),
    ADD CONSTRAINT "product_variants_packaging_cost_range" CHECK ("default_packaging_cost" >= 0),
    ADD CONSTRAINT "product_variants_return_rate_range" CHECK ("estimated_return_rate" BETWEEN 0 AND 100);

CREATE TABLE "pack_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "operator_id" UUID,
    "status" VARCHAR(10) NOT NULL DEFAULT 'WAITING',
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "auto_label_triggered" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pack_sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pack_sessions_status_known" CHECK ("status" IN ('WAITING', 'SCANNING', 'COMPLETED'))
);

CREATE TABLE "pack_session_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "sku" VARCHAR(100) NOT NULL,
    "barcode" VARCHAR(50) NOT NULL,
    "required_qty" INTEGER NOT NULL,
    "scanned_qty" INTEGER NOT NULL DEFAULT 0,
    "last_scanned_at" TIMESTAMPTZ,

    CONSTRAINT "pack_session_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pack_session_items_qty_valid" CHECK ("required_qty" > 0 AND "scanned_qty" BETWEEN 0 AND "required_qty")
);

CREATE TABLE "rule_engine_rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "category" VARCHAR(10) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 10,
    "conditions_json" JSONB NOT NULL,
    "actions_json" JSONB NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID,
    "deleted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_engine_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rule_engine_rules_category_known" CHECK ("category" IN ('ORDER', 'SHIPPING', 'CATALOG', 'FINANCE')),
    CONSTRAINT "rule_engine_rules_priority_range" CHECK ("priority" BETWEEN 0 AND 1000),
    CONSTRAINT "rule_engine_rules_json_arrays"
      CHECK (jsonb_typeof("conditions_json") = 'array' AND jsonb_typeof("actions_json") = 'array')
);

CREATE TABLE "rule_engine_logs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "entity_type" VARCHAR(10) NOT NULL,
    "entity_id" UUID NOT NULL,
    "action_taken" VARCHAR(200) NOT NULL,
    "is_dry_run" BOOLEAN NOT NULL DEFAULT false,
    "executed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_engine_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rule_engine_logs_entity_type_known" CHECK ("entity_type" IN ('ORDER', 'PRODUCT'))
);

CREATE UNIQUE INDEX "pack_sessions_tenant_id_id_key" ON "pack_sessions"("tenant_id", "id");
-- One open packing session per order.
CREATE UNIQUE INDEX "pack_sessions_open_order_key" ON "pack_sessions"("tenant_id", "order_id") WHERE "status" <> 'COMPLETED';
CREATE UNIQUE INDEX "pack_session_items_tenant_id_session_id_barcode_key" ON "pack_session_items"("tenant_id", "session_id", "barcode");
CREATE UNIQUE INDEX "rule_engine_rules_tenant_id_id_key" ON "rule_engine_rules"("tenant_id", "id");
CREATE INDEX "rule_engine_rules_active_idx" ON "rule_engine_rules"("tenant_id", "category", "priority") WHERE "is_active" AND "deleted_at" IS NULL;
-- One starter rule per name and tenant, so the seed (and the lazy seed for new tenants) is idempotent.
CREATE UNIQUE INDEX "rule_engine_rules_system_name_key" ON "rule_engine_rules"("tenant_id", "name") WHERE "is_system" AND "deleted_at" IS NULL;
CREATE INDEX "rule_engine_logs_tenant_id_executed_at_idx" ON "rule_engine_logs"("tenant_id", "executed_at" DESC);

ALTER TABLE "pack_sessions"
    ADD CONSTRAINT "pack_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "pack_sessions_order_fkey" FOREIGN KEY ("tenant_id", "company_id", "order_id")
      REFERENCES "orders"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pack_session_items"
    ADD CONSTRAINT "pack_session_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "pack_session_items_session_fkey" FOREIGN KEY ("tenant_id", "session_id")
      REFERENCES "pack_sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_engine_rules"
    ADD CONSTRAINT "rule_engine_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "rule_engine_rules_company_fkey" FOREIGN KEY ("tenant_id", "company_id")
      REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_engine_logs"
    ADD CONSTRAINT "rule_engine_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "rule_engine_logs_rule_fkey" FOREIGN KEY ("tenant_id", "rule_id")
      REFERENCES "rule_engine_rules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Four starter rules per existing tenant. They are seeded OFF: they flag and hold, so the owner switches them on.
INSERT INTO "rule_engine_rules" ("id", "tenant_id", "name", "category", "is_active", "priority", "conditions_json", "actions_json", "is_system")
SELECT gen_random_uuid(), t."id", r."name", r."category", false, r."priority", r."conditions"::jsonb, r."actions"::jsonb, true
FROM "tenants" t
CROSS JOIN (VALUES
  ('Zararına Satış Koruması', 'FINANCE', 1,
   '[{"field":"profit_margin","operator":"<","value":10}]',
   '[{"type":"HOLD_INVOICE"},{"type":"FLAG_EXCEPTION","note":"Marj < %10"}]'),
  ('Akıllı Kargo Birleştirme', 'SHIPPING', 2,
   '[{"field":"same_customer_orders_2h","operator":">=","value":2}]',
   '[{"type":"FLAG_EXCEPTION","note":"Aynı müşteriden 2 saat içinde 2. sipariş: tek pakette birleştir"}]'),
  ('Ağır Desi Kargo Yönlendirme', 'SHIPPING', 3,
   '[{"field":"desi","operator":">","value":10}]',
   '[{"type":"SET_CARRIER","carrier":"Yurtiçi Kargo"}]'),
  ('Kritik Stok Fiyat & Başlık Kuralı', 'CATALOG', 4,
   '[{"field":"atp_stock","operator":"<","value":5}]',
   '[{"type":"RAISE_PRICE_PERCENT","value":10},{"type":"ADD_TITLE_SUFFIX","value":"Son Ürünler"}]')
) AS r("name", "category", "priority", "conditions", "actions")
ON CONFLICT ("tenant_id", "name") WHERE "is_system" AND "deleted_at" IS NULL DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "pack_sessions", "pack_session_items", "rule_engine_rules", "rule_engine_logs" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "pack_sessions", "pack_session_items", "rule_engine_rules" TO tm_app;
    -- Logs are append-only.
    GRANT SELECT, INSERT ON "rule_engine_logs" TO tm_app;
  END IF;
END $$;
