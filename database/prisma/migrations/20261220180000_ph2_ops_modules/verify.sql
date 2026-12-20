SELECT 'orders_columns_added',
       count(*) = 13,
       count(*)::text
FROM information_schema.columns
WHERE table_name = 'orders'
  AND column_name IN ('sla_deadline','packaging_cost','estimated_return_cost','acos_cost','net_profit','profit_margin',
                      'exception_type','exception_note','pack_status','label_printed','label_printed_at',
                      'invoice_created','invoice_created_at');

SELECT 'variant_columns_added',
       count(*) = 3,
       count(*)::text
FROM information_schema.columns
WHERE table_name = 'product_variants'
  AND column_name IN ('safety_stock','default_packaging_cost','estimated_return_rate');

SELECT 'new_tables',
       count(*) = 4,
       count(*)::text
FROM information_schema.tables
WHERE table_name IN ('pack_sessions','pack_session_items','rule_engine_rules','rule_engine_logs');

SELECT 'starter_rules_seeded_off',
       count(*) = 4 * (SELECT count(*) FROM tenants) AND count(*) FILTER (WHERE is_active) = 0,
       count(*)::text
FROM rule_engine_rules
WHERE is_system;

SELECT 'existing_orders_unflagged',
       count(*) = 0,
       count(*)::text
FROM orders
WHERE exception_type IS NOT NULL OR pack_status <> 'PENDING' OR net_profit IS NOT NULL;

SELECT 'one_open_session_per_order',
       to_regclass('public.pack_sessions_open_order_key') IS NOT NULL,
       'pack_sessions_open_order_key';

SELECT 'logs_append_only_for_app_role',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT (has_table_privilege('tm_app', 'public.rule_engine_logs', 'UPDATE')
                 OR has_table_privilege('tm_app', 'public.rule_engine_logs', 'DELETE')),
       'rule_engine_logs';
