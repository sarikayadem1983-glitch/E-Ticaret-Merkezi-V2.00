-- Suggested Trendyol cargo provider code set by the rule engine (manual approval required to send).
-- Existing orders keep NULL; both columns are set or cleared together.
ALTER TABLE "orders"
  ADD COLUMN "suggested_carrier" VARCHAR(20),
  ADD COLUMN "suggested_carrier_note" VARCHAR(500);

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_suggested_carrier_valid"
    CHECK (
      ("suggested_carrier" IS NULL AND "suggested_carrier_note" IS NULL)
      OR (
        -- Explicit: NULL IN (...) is NULL, which a CHECK accepts.
        "suggested_carrier" IS NOT NULL
        AND "suggested_carrier" IN (
          'YKMP',
          'ARASMP',
          'SURATMP',
          'HOROZMP',
          'DHLECOMMP',
          'PTTMP',
          'CEVAMP',
          'TEXMP',
          'KOLAYGELSINMP'
        )
        AND "suggested_carrier_note" IS NOT NULL
      )
    );
