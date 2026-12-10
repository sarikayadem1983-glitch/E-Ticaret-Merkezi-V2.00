-- Test rows for down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-000000006f01', 'rehearsal-prf', 'rehearsal-prf-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-000000006f02', '00000000-0000-4000-8000-000000006f01', 'Prova', '9876543210', 'X', 'Y', 'Z', 'W', now());
INSERT INTO cost_profiles (id, tenant_id, company_id, channel, commission_pct, updated_at)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000006f01', '00000000-0000-4000-8000-000000006f02', 'trendyol', 15.00, now());
COMMIT;
