-- SUB-03 post-migration verification (all rows must return 't').
SELECT 'sub03_tables_exist' AS check_name,
  (SELECT count(*) = 3 FROM information_schema.tables
   WHERE table_schema = 'public'
     AND table_name IN ('subscriptions', 'payment_checkout_sessions', 'payment_webhook_events')) AS ok;

SELECT 'sub03_checkout_idempotency_unique' AS check_name,
  EXISTS (SELECT 1 FROM pg_indexes
          WHERE tablename = 'payment_checkout_sessions'
            AND indexname = 'payment_checkout_sessions_tenant_id_idempotency_key_key') AS ok;

SELECT 'sub03_webhook_pk' AS check_name,
  EXISTS (SELECT 1 FROM pg_constraint
          WHERE conname = 'payment_webhook_events_pkey') AS ok;

SELECT 'sub03_tm_app_no_delete' AS check_name,
  (NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
   OR (
     NOT has_table_privilege('tm_app', 'subscriptions', 'DELETE')
     AND NOT has_table_privilege('tm_app', 'payment_checkout_sessions', 'DELETE')
     AND NOT has_table_privilege('tm_app', 'payment_webhook_events', 'DELETE')
   )) AS ok;
