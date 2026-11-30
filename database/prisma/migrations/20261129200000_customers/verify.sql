SELECT 'customers_table', (to_regclass('public.customers') IS NOT NULL)::text::char, 'customers table';
SELECT 'customers_pii_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'customers'::regclass AND conname = 'customers_pii_complete')::text::char, 'encrypted parts complete';
SELECT 'orders_customer_fk', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'orders'::regclass AND conname = 'orders_customer_fkey')::text::char, 'order to customer';
SELECT 'audit_pii_values', ((SELECT count(*) FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'audit_action' AND e.enumlabel IN ('PII_READ','PII_ERASED')) = 2)::text::char, 'audit actions';
