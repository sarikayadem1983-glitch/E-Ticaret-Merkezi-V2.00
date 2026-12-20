-- PH2-01 rollback. Refuses to drop tables that hold rows the owner created.
DO $$
BEGIN
  IF to_regclass('public.pack_sessions') IS NOT NULL AND (SELECT count(*) FROM "pack_sessions") > 0 THEN
    RAISE EXCEPTION 'pack_sessions is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.rule_engine_logs') IS NOT NULL AND (SELECT count(*) FROM "rule_engine_logs") > 0 THEN
    RAISE EXCEPTION 'rule_engine_logs is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.rule_engine_rules') IS NOT NULL
     AND (SELECT count(*) FROM "rule_engine_rules" WHERE NOT "is_system" OR "is_active") > 0 THEN
    RAISE EXCEPTION 'rule_engine_rules holds owner rules; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "rule_engine_logs";
DROP TABLE IF EXISTS "rule_engine_rules";
DROP TABLE IF EXISTS "pack_session_items";
DROP TABLE IF EXISTS "pack_sessions";

ALTER TABLE "product_variants"
    DROP CONSTRAINT IF EXISTS "product_variants_safety_stock_range",
    DROP CONSTRAINT IF EXISTS "product_variants_packaging_cost_range",
    DROP CONSTRAINT IF EXISTS "product_variants_return_rate_range",
    DROP COLUMN IF EXISTS "safety_stock",
    DROP COLUMN IF EXISTS "default_packaging_cost",
    DROP COLUMN IF EXISTS "estimated_return_rate";

DROP INDEX IF EXISTS "orders_tenant_id_exception_type_idx";
DROP INDEX IF EXISTS "orders_tenant_id_sla_deadline_idx";
DROP INDEX IF EXISTS "orders_tenant_id_pack_status_idx";
ALTER TABLE "orders"
    DROP CONSTRAINT IF EXISTS "orders_costs_not_negative",
    DROP CONSTRAINT IF EXISTS "orders_exception_type_known",
    DROP CONSTRAINT IF EXISTS "orders_exception_note_length",
    DROP CONSTRAINT IF EXISTS "orders_pack_status_known",
    DROP COLUMN IF EXISTS "sla_deadline",
    DROP COLUMN IF EXISTS "packaging_cost",
    DROP COLUMN IF EXISTS "estimated_return_cost",
    DROP COLUMN IF EXISTS "acos_cost",
    DROP COLUMN IF EXISTS "net_profit",
    DROP COLUMN IF EXISTS "profit_margin",
    DROP COLUMN IF EXISTS "exception_type",
    DROP COLUMN IF EXISTS "exception_note",
    DROP COLUMN IF EXISTS "pack_status",
    DROP COLUMN IF EXISTS "label_printed",
    DROP COLUMN IF EXISTS "label_printed_at",
    DROP COLUMN IF EXISTS "invoice_created",
    DROP COLUMN IF EXISTS "invoice_created_at";
