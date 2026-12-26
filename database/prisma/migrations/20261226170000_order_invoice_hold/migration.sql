-- Local invoice hold set by the rule engine's HOLD_INVOICE action.
-- Existing orders keep NULL; both columns are set or cleared together.
ALTER TABLE "orders"
  ADD COLUMN "invoice_hold_at" TIMESTAMPTZ,
  ADD COLUMN "invoice_hold_note" VARCHAR(500);

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_invoice_hold_valid"
    CHECK (
      ("invoice_hold_at" IS NULL AND "invoice_hold_note" IS NULL)
      OR ("invoice_hold_at" IS NOT NULL AND "invoice_hold_note" IS NOT NULL)
    );
