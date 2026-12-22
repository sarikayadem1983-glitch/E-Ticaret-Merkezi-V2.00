-- Allow RULE_FLAG as an order exception type written by the rule engine's manual apply action.
-- Only widens the existing CHECK constraint; no other schema or data changes.
ALTER TABLE "orders"
    DROP CONSTRAINT IF EXISTS "orders_exception_type_known",
    ADD CONSTRAINT "orders_exception_type_known"
      CHECK ("exception_type" IS NULL OR "exception_type" IN ('SLA_CRITICAL', 'LOSS_ORDER', 'MISSING_ADDRESS', 'STOCK_CONFLICT', 'RULE_FLAG'));
