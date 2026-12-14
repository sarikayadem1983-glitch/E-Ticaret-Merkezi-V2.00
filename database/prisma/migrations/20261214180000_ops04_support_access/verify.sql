SELECT 'support_grants_table',
       to_regclass('public.support_access_grants') IS NOT NULL,
       'support_access_grants';

SELECT 'support_grants_constraints',
       count(*) = 3,
       count(*)::text
FROM pg_constraint
WHERE conrelid = 'public.support_access_grants'::regclass AND contype = 'c';

SELECT 'app_role_cannot_delete_grants',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT has_table_privilege('tm_app', 'public.support_access_grants', 'DELETE'),
       'tm_app';
