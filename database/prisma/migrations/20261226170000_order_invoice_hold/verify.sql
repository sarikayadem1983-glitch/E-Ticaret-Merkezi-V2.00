SELECT 'invoice_hold_columns_nullable',
       (
         SELECT count(*) = 2
         FROM pg_attribute
         WHERE attrelid = 'public.orders'::regclass
           AND NOT attisdropped
           AND NOT attnotnull
           AND (
             (attname = 'invoice_hold_at' AND format_type(atttypid, atttypmod) = 'timestamp with time zone')
             OR (attname = 'invoice_hold_note' AND format_type(atttypid, atttypmod) = 'character varying(500)')
           )
       ),
       'orders.invoice_hold_at (timestamptz) and invoice_hold_note (varchar 500) exist and are nullable';

SELECT 'check_invoice_hold_valid',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'orders_invoice_hold_valid'
           AND conrelid = 'public.orders'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%invoice_hold_at%'
           AND pg_get_constraintdef(oid) LIKE '%invoice_hold_note%'
       ),
       'orders_invoice_hold_valid CHECK constraint exists';

SELECT 'no_existing_held_orders',
       (SELECT count(*) FROM "orders" WHERE "invoice_hold_at" IS NOT NULL) = 0,
       (SELECT count(*)::text FROM "orders" WHERE "invoice_hold_at" IS NOT NULL);
