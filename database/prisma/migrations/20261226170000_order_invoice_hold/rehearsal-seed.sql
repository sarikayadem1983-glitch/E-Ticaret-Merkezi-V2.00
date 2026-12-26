-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fa01', 'rehearsal-invoice-hold', 'rehearsal-invoice-hold-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fa02', '00000000-0000-4000-8000-00000000fa01', 'Prova Fatura Durdurma A.Ş.', '9000000027', 'Kadıköy', 'Moda Cad. No: 2', 'Kadıköy', 'İstanbul', now());
INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, invoice_hold_at, invoice_hold_note, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fa03', '00000000-0000-4000-8000-00000000fa01', '00000000-0000-4000-8000-00000000fa02', 'manual', 'created', 'TRY', 100.00, 100.00, now(), now(), 'Zararına Satış Koruması', now());
COMMIT;
