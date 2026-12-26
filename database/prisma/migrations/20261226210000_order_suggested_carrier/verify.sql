SELECT 'suggested_carrier_columns_nullable',
       (
         SELECT count(*) = 2
         FROM pg_attribute
         WHERE attrelid = 'public.orders'::regclass
           AND NOT attisdropped
           AND NOT attnotnull
           AND (
             (attname = 'suggested_carrier' AND format_type(atttypid, atttypmod) = 'character varying(20)')
             OR (attname = 'suggested_carrier_note' AND format_type(atttypid, atttypmod) = 'character varying(500)')
           )
       ),
       'orders.suggested_carrier (varchar 20) and suggested_carrier_note (varchar 500) exist and are nullable';

SELECT 'check_suggested_carrier_valid',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'orders_suggested_carrier_valid'
           AND conrelid = 'public.orders'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%suggested_carrier%'
           AND pg_get_constraintdef(oid) LIKE '%suggested_carrier_note%'
           AND pg_get_constraintdef(oid) LIKE '%suggested_carrier IS NOT NULL%'
           AND pg_get_constraintdef(oid) LIKE '%YKMP%'
           AND pg_get_constraintdef(oid) LIKE '%KOLAYGELSINMP%'
       ),
       'orders_suggested_carrier_valid CHECK constraint exists';

SELECT 'no_existing_suggested_carrier_orders',
       (SELECT count(*) FROM "orders" WHERE "suggested_carrier" IS NOT NULL) = 0,
       (SELECT count(*)::text FROM "orders" WHERE "suggested_carrier" IS NOT NULL);
