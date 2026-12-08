SELECT 'tenants_limits_lock', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'limits_lock')::text::char, 'limit lock column';
SELECT 'e_invoices_quota_period', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'e_invoices' AND column_name = 'quota_period')::text::char, 'invoice quota period column';
SELECT 'e_invoice_usage_table', (to_regclass('public.e_invoice_usage') IS NOT NULL)::text::char, 'usage table';
SELECT 'e_invoice_usage_counts_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'e_invoice_usage'::regclass AND conname = 'e_invoice_usage_counts_valid')::text::char, 'consumed >= used >= 0';
SELECT 'e_invoice_usage_app_no_delete', (NOT has_table_privilege('tm_app', 'e_invoice_usage', 'DELETE'))::text::char, 'app role cannot delete usage';
