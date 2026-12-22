SELECT 'column_content_sha256_nullable_char64',
       EXISTS (
         SELECT 1
         FROM pg_attribute
         WHERE attrelid = 'public.product_images'::regclass
           AND attname = 'content_sha256'
           AND NOT attisdropped
           AND NOT attnotnull
           AND format_type(atttypid, atttypmod) = 'character(64)'
       ),
       'product_images.content_sha256 exists and is nullable CHAR(64)';

SELECT 'check_content_sha256_valid',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'product_images_content_sha256_valid'
           AND conrelid = 'public.product_images'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%content_sha256%'
           AND pg_get_constraintdef(oid) LIKE '%^[0-9a-f]{64}$%'
       ),
       'product_images_content_sha256_valid CHECK constraint exists';
