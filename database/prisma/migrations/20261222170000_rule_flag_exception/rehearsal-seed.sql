-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f901', 'rehearsal-rule-flag', 'rehearsal-rule-flag-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f902', '00000000-0000-4000-8000-00000000f901', 'Prova Kural A.Ş.', '9000000019', 'Kadıköy', 'Moda Cad. No: 1', 'Kadıköy', 'İstanbul', now());
INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, exception_type, exception_note, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f903', '00000000-0000-4000-8000-00000000f901', '00000000-0000-4000-8000-00000000f902', 'manual', 'created', 'TRY', 100.00, 100.00, now(), 'RULE_FLAG', 'Prova kural uyarısı', now());
COMMIT;
