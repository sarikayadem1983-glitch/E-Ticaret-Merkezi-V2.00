-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at) VALUES ('00000000-0000-4000-8000-00000000c3a1', 'rehearsal-crm', 'rehearsal-crm-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000c3a2', '00000000-0000-4000-8000-00000000c3a1', 'Prova', '1234567890', 'X', 'Y', 'Z', 'W', now());
INSERT INTO suppliers (id, tenant_id, company_id, name, updated_at) VALUES (gen_random_uuid(), '00000000-0000-4000-8000-00000000c3a1', '00000000-0000-4000-8000-00000000c3a2', 'Prova', now());
COMMIT;
