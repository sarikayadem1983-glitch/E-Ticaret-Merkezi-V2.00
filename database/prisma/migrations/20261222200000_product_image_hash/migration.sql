-- R-28: store SHA-256 hex digest of uploaded bytes so retries on the same
-- product and variant do not create duplicate product_images rows.
-- Existing rows remain NULL.
ALTER TABLE "product_images" ADD COLUMN "content_sha256" CHAR(64);

ALTER TABLE "product_images"
    ADD CONSTRAINT "product_images_content_sha256_valid"
      CHECK ("content_sha256" IS NULL OR "content_sha256" ~ '^[0-9a-f]{64}$');
