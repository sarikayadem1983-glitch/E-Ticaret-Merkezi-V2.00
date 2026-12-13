-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at) VALUES ('00000000-0000-4000-8000-00000000d5a1', 'rehearsal-dsh', 'rehearsal-dsh-tenant', now());
INSERT INTO users (id, name, email, password_hash, updated_at) VALUES ('00000000-0000-4000-8000-00000000d5a2', 'Prova', 'rehearsal-dsh@example.invalid', 'x', now());
INSERT INTO tenant_memberships (tenant_id, user_id, updated_at) VALUES ('00000000-0000-4000-8000-00000000d5a1', '00000000-0000-4000-8000-00000000d5a2', now());
INSERT INTO notifications (id, tenant_id, user_id, type, title, body, dedupe_key)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-00000000d5a1', '00000000-0000-4000-8000-00000000d5a2', 'sync.failed', 'Prova', 'Prova', 'rehearsal');
COMMIT;
