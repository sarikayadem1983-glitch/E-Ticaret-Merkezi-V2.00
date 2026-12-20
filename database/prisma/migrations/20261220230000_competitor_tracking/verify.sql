SELECT 'new_tables',
       count(*) = 2,
       count(*)::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('competitors','competitor_snapshots');

SELECT 'snapshot_needs_a_value',
       (SELECT count(*) FROM pg_constraint WHERE conname = 'competitor_snapshots_has_value') = 1,
       'competitor_snapshots_has_value';

SELECT 'snapshot_composite_fk_to_competitor',
       (SELECT count(*) FROM pg_constraint WHERE conname = 'competitor_snapshots_competitor_fkey') = 1,
       'competitor_snapshots_competitor_fkey';

SELECT 'tables_start_empty',
       (SELECT count(*) FROM competitors) = 0 AND (SELECT count(*) FROM competitor_snapshots) = 0,
       'no rows';

SELECT 'snapshots_append_only_for_app_role',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT (has_table_privilege('tm_app', 'public.competitor_snapshots', 'UPDATE')
                 OR has_table_privilege('tm_app', 'public.competitor_snapshots', 'DELETE')),
       'competitor_snapshots';

SELECT 'competitors_no_delete_for_app_role',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT has_table_privilege('tm_app', 'public.competitors', 'DELETE'),
       'competitors';
