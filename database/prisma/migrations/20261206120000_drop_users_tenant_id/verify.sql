SELECT 'users_tenant_id_dropped', (NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'tenant_id'))::text::char, 'legacy column gone';
SELECT 'users_tenant_id_indexes_dropped', (NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'users' AND indexname IN ('users_tenant_id_idx', 'users_tenant_id_id_key')))::text::char, 'legacy indexes gone';
SELECT 'users_is_active_kept', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_active' AND is_nullable = 'NO')::text::char, 'global account switch kept';
SELECT 'app_can_read_users', has_table_privilege('tm_app', 'users', 'SELECT')::text::char, 'app role grants unchanged';
