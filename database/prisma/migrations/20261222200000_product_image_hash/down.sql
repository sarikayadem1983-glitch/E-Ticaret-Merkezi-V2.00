-- Rollback: drop content_sha256 constraint and column from product_images.
ALTER TABLE "product_images"
    DROP CONSTRAINT IF EXISTS "product_images_content_sha256_valid",
    DROP COLUMN IF EXISTS "content_sha256";
