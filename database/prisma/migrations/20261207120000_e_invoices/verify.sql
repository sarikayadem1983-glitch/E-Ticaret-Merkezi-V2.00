SELECT 'e_invoice_accounts_table', (to_regclass('public.e_invoice_accounts') IS NOT NULL)::text::char, 'integrator accounts table';
SELECT 'e_invoices_table', (to_regclass('public.e_invoices') IS NOT NULL)::text::char, 'e-invoices table';
SELECT 'e_invoices_order_live_unique', EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'e_invoices_order_live_key')::text::char, 'one live invoice per order';
SELECT 'e_invoices_sent_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'e_invoices'::regclass AND conname = 'e_invoices_sent_valid')::text::char, 'sent needs confirmed state';
SELECT 'e_invoices_app_no_delete', (NOT has_table_privilege('tm_app', 'e_invoices', 'DELETE'))::text::char, 'app role cannot delete invoices';
SELECT 'e_invoice_accounts_app_no_delete', (NOT has_table_privilege('tm_app', 'e_invoice_accounts', 'DELETE'))::text::char, 'app role cannot delete accounts';
