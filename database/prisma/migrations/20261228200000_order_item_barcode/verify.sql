SELECT 'order_item_barcode_column_nullable',
       (
         SELECT count(*) = 1
         FROM pg_attribute
         WHERE attrelid = 'public.order_items'::regclass
           AND NOT attisdropped
           AND NOT attnotnull
           AND attname = 'barcode'
           AND format_type(atttypid, atttypmod) = 'character varying(100)'
       ),
       'order_items.barcode (varchar 100) exists and is nullable';

SELECT 'check_order_item_barcode_not_blank',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'order_items_barcode_not_blank'
           AND conrelid = 'public.order_items'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%barcode%'
           AND pg_get_constraintdef(oid) LIKE '%btrim%'
       ),
       'order_items_barcode_not_blank CHECK constraint exists';

SELECT 'no_existing_order_item_barcodes',
       (SELECT count(*) FROM "order_items" WHERE "barcode" IS NOT NULL) = 0,
       (SELECT count(*)::text FROM "order_items" WHERE "barcode" IS NOT NULL);

SELECT 'pack_session_items_delete_grant',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR has_table_privilege('tm_app', 'public.pack_session_items', 'DELETE'),
       'tm_app has DELETE privilege on pack_session_items';
