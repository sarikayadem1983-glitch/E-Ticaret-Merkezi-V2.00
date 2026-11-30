SELECT 'import_jobs_table', (to_regclass('public.import_jobs') IS NOT NULL)::text::char, 'import jobs table';
SELECT 'import_jobs_counts_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'import_jobs'::regclass AND conname = 'import_jobs_counts')::text::char, 'resume cursor bounds';
SELECT 'import_jobs_app_no_delete', (NOT has_table_privilege('tm_app', 'import_jobs', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'import_jobs_one_active', (to_regclass('public.import_jobs_one_active_per_company') IS NOT NULL)::text::char, 'one active import per company';
