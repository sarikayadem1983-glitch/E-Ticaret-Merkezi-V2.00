-- CRM-03 rollback. Refuses to drop tables that hold live rows.
DO $$
BEGIN
  IF to_regclass('public.suppliers') IS NOT NULL AND (SELECT count(*) FROM "suppliers") > 0 THEN
    RAISE EXCEPTION 'suppliers is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.purchase_orders') IS NOT NULL AND (SELECT count(*) FROM "purchase_orders") > 0 THEN
    RAISE EXCEPTION 'purchase_orders is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.purchase_order_lines') IS NOT NULL AND (SELECT count(*) FROM "purchase_order_lines") > 0 THEN
    RAISE EXCEPTION 'purchase_order_lines is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.purchase_receipts') IS NOT NULL AND (SELECT count(*) FROM "purchase_receipts") > 0 THEN
    RAISE EXCEPTION 'purchase_receipts is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "purchase_receipts";
DROP TABLE IF EXISTS "purchase_order_lines";
DROP TABLE IF EXISTS "purchase_orders";
DROP TABLE IF EXISTS "suppliers";

ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_reference_type_known";
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reference_type_known" CHECK ("reference_type" IS NULL OR "reference_type" IN ('order', 'order_item', 'sync_job', 'transfer', 'manual'));
