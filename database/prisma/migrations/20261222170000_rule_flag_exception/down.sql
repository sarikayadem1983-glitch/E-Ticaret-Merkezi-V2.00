-- Rollback: restore the original 4-value orders_exception_type_known CHECK.
-- Refuses to run while any order carries exception_type = 'RULE_FLAG'.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "orders" WHERE "exception_type" = 'RULE_FLAG') THEN
    RAISE EXCEPTION 'orders contains RULE_FLAG rows; refusing rollback';
  END IF;
END $$;

ALTER TABLE "orders"
    DROP CONSTRAINT IF EXISTS "orders_exception_type_known",
    ADD CONSTRAINT "orders_exception_type_known"
      CHECK ("exception_type" IS NULL OR "exception_type" IN ('SLA_CRITICAL', 'LOSS_ORDER', 'MISSING_ADDRESS', 'STOCK_CONFLICT'));
