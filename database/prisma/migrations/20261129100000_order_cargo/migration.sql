-- SHP-02: marketplace cargo data on orders. Additive and nullable; existing
-- orders keep NULL until the next channel pull. Labels are not stored: they are
-- fetched from the marketplace on demand.
ALTER TABLE "orders"
  ADD COLUMN "cargo_provider" VARCHAR(100),
  ADD COLUMN "tracking_no" VARCHAR(100),
  ADD COLUMN "tracking_url" VARCHAR(500);

ALTER TABLE "orders" ADD CONSTRAINT "orders_cargo_valid"
CHECK (
  ("tracking_no" IS NULL OR "tracking_no" ~ '^[A-Za-z0-9-]{1,100}$')
  AND ("tracking_url" IS NULL OR "tracking_url" ~ '^https://')
) NOT VALID;

-- Validate separately: takes SHARE UPDATE EXCLUSIVE, so writes are not blocked.
ALTER TABLE "orders" VALIDATE CONSTRAINT "orders_cargo_valid";
