-- OPS-04 stage 1 post-migration verification (rows: name|t/f|detail).
SELECT 'platform_admins_table', (to_regclass('public.platform_admins') IS NOT NULL)::text::char, 'table';
SELECT 'platform_admins_app_no_delete', (NOT has_table_privilege('tm_app', 'platform_admins', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'platform_audit_logs_table', (to_regclass('public.platform_audit_logs') IS NOT NULL)::text::char, 'table';
SELECT 'platform_audit_logs_app_no_update', (NOT has_table_privilege('tm_app', 'platform_audit_logs', 'UPDATE'))::text::char, 'append only';
SELECT 'platform_audit_logs_app_no_delete', (NOT has_table_privilege('tm_app', 'platform_audit_logs', 'DELETE'))::text::char, 'append only';
SELECT 'platform_audit_logs_triggers', (count(*) = 2)::text::char, 'immutability triggers' FROM pg_trigger WHERE tgrelid = to_regclass('public.platform_audit_logs') AND NOT tgisinternal;
