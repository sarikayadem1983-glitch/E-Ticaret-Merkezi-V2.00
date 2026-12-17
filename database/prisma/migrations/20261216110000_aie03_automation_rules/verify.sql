SELECT 'automation_tables',
       to_regclass('public.automation_rules') IS NOT NULL
         AND to_regclass('public.automation_suggestions') IS NOT NULL,
       'automation_rules, automation_suggestions';

SELECT 'automation_checks',
       count(*) = 6,
       count(*)::text
FROM pg_constraint
WHERE conrelid IN ('public.automation_rules'::regclass, 'public.automation_suggestions'::regclass)
  AND contype = 'c';

SELECT 'automation_one_pending_index',
       to_regclass('public.automation_suggestions_pending_key') IS NOT NULL,
       'automation_suggestions_pending_key';

SELECT 'app_role_cannot_delete_automations',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT (has_table_privilege('tm_app', 'public.automation_rules', 'DELETE')
                 OR has_table_privilege('tm_app', 'public.automation_suggestions', 'DELETE')),
       'tm_app';
