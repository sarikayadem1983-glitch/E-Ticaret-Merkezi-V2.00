SELECT 'check_allows_rule_flag',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'orders_exception_type_known'
           AND conrelid = 'public.orders'::regclass
           AND pg_get_constraintdef(oid) LIKE '%RULE_FLAG%'
           AND pg_get_constraintdef(oid) LIKE '%SLA_CRITICAL%'
           AND pg_get_constraintdef(oid) LIKE '%LOSS_ORDER%'
           AND pg_get_constraintdef(oid) LIKE '%MISSING_ADDRESS%'
           AND pg_get_constraintdef(oid) LIKE '%STOCK_CONFLICT%'
       ),
       'orders_exception_type_known includes RULE_FLAG';

SELECT 'no_existing_rule_flag_orders',
       (SELECT count(*) FROM "orders" WHERE "exception_type" = 'RULE_FLAG') = 0,
       (SELECT count(*)::text FROM "orders" WHERE "exception_type" = 'RULE_FLAG');
