-- OPS-04 stage 2 post-migration verification (rows: name|t/f|detail).
SELECT 'tenant_modules_table', (to_regclass('public.tenant_modules') IS NOT NULL)::text::char, 'table';
SELECT 'tenant_modules_app_no_delete', (NOT has_table_privilege('tm_app', 'tenant_modules', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'tenant_modules_empty', (count(*) = 0)::text::char, 'no store changes access by migrating' FROM tenant_modules;
