-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at) VALUES ('00000000-0000-4000-8000-00000000f501', 'rehearsal-portal', 'rehearsal-portal-tenant', now());
INSERT INTO tenant_modules (tenant_id, module, status, reason, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f501', 'panel', 'disabled', 'prova', now());
COMMIT;
