-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at) VALUES ('00000000-0000-4000-8000-00000000f502', 'rehearsal-support', 'rehearsal-support-tenant', now());
INSERT INTO support_access_grants (id, tenant_id, admin_id, reason, minutes)
  VALUES ('00000000-0000-4000-8000-00000000f503', '00000000-0000-4000-8000-00000000f502', '00000000-0000-4000-8000-00000000f504', 'prova', 60);
COMMIT;
