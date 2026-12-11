-- EFT-03: seed a cancel_reason on a throwaway invoice so down.sql must refuse and change nothing.
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000ef01', 'rehearsal-eft03', 'rehearsal-eft03-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000ef02', '00000000-0000-4000-8000-00000000ef01', 'Prova', '1111111111', 'X', 'Y', 'Z', 'W', now());
INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, discount_total, channel_discount_total, shipping_total, total, ordered_at, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000ef03', '00000000-0000-4000-8000-00000000ef01', '00000000-0000-4000-8000-00000000ef02', 'manual', 'created', 'TRY', 100, 0, 0, 0, 100, now(), now());
INSERT INTO e_invoice_accounts (id, tenant_id, company_id, provider, mode, credentials_ciphertext, credentials_iv, credentials_tag, wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000ef04', '00000000-0000-4000-8000-00000000ef01', '00000000-0000-4000-8000-00000000ef02', 'trendyol-efaturam', 'test', E'\\x01', E'\\x01', E'\\x01', E'\\x01', E'\\x01', E'\\x01', 'k1', '{}', now());
INSERT INTO e_invoices (id, tenant_id, company_id, account_id, order_id, ettn, profile, status, cancel_reason, currency, net_total, vat_total, gross_total, lines, created_by, cancelled_at, updated_at)
  VALUES (gen_random_uuid(), '00000000-0000-4000-8000-00000000ef01', '00000000-0000-4000-8000-00000000ef02', '00000000-0000-4000-8000-00000000ef04', '00000000-0000-4000-8000-00000000ef03', gen_random_uuid(), 'EARSIVFATURA', 'cancelled', 'Test iptal', 'TRY', 100, 0, 100, '[]', '00000000-0000-4000-8000-00000000ef01', now(), now());
COMMIT;
