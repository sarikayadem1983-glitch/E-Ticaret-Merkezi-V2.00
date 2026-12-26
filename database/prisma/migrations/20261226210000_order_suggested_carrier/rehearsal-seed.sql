-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fc01', 'rehearsal-suggested-carrier', 'rehearsal-suggested-carrier-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fc02', '00000000-0000-4000-8000-00000000fc01', 'Prova Kargo Önerisi A.Ş.', '9000000035', 'Kadıköy', 'Moda Cad. No: 3', 'Kadıköy', 'İstanbul', now());
INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, suggested_carrier, suggested_carrier_note, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fc03', '00000000-0000-4000-8000-00000000fc01', '00000000-0000-4000-8000-00000000fc02', 'trendyol', 'created', 'TRY', 100.00, 100.00, now(), 'YKMP', 'Yüksek desi kuralı', now());
COMMIT;
