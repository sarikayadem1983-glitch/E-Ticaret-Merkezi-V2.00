SELECT 'new_table',
       count(*) = 1,
       count(*)::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'ledger_entries';

SELECT 'return_shipping_only_expense',
       (SELECT count(*) FROM pg_constraint WHERE conname = 'ledger_entries_return_shipping_is_expense') = 1,
       'ledger_entries_return_shipping_is_expense';

SELECT 'amount_positive_check',
       (SELECT count(*) FROM pg_constraint WHERE conname = 'ledger_entries_amount_positive') = 1,
       'ledger_entries_amount_positive';

SELECT 'table_starts_empty',
       (SELECT count(*) FROM ledger_entries) = 0,
       'no rows';

SELECT 'no_delete_for_app_role',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT has_table_privilege('tm_app', 'public.ledger_entries', 'DELETE'),
       'ledger_entries';
