-- DSH-03 post-migration verification (rows: name|t/f|detail).
SELECT 'notifications_table', (to_regclass('public.notifications') IS NOT NULL)::text::char, 'table';
SELECT 'notifications_app_no_delete', (NOT has_table_privilege('tm_app', 'notifications', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'notification_preferences_table', (to_regclass('public.notification_preferences') IS NOT NULL)::text::char, 'table';
SELECT 'notification_preferences_app_no_delete', (NOT has_table_privilege('tm_app', 'notification_preferences', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'notifications_dedupe_key', (to_regclass('public.notifications_tenant_id_user_id_dedupe_key_key') IS NOT NULL)::text::char, 'one notification per key';
