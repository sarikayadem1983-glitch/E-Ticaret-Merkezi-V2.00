-- Physical product barcode reported by the channel; snapshot at order time.
-- Existing order items keep NULL; non-null values must not be blank.
ALTER TABLE "order_items"
  ADD COLUMN "barcode" VARCHAR(100);

ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_barcode_not_blank"
    CHECK ("barcode" IS NULL OR length(btrim("barcode")) > 0);

-- Lets PickPackService rebuild the lines of an open packing session when their barcodes change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    GRANT DELETE ON "pack_session_items" TO tm_app;
  END IF;
END $$;
