-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f701', 'rehearsal-qna', 'rehearsal-qna-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f702', '00000000-0000-4000-8000-00000000f701', 'Prova Ticaret A.Ş.', '9000000009', 'Kadıköy', 'Moda Cad. No: 1', 'Kadıköy', 'İstanbul', now());
INSERT INTO channel_accounts (id, tenant_id, company_id, channel, name, credentials_ciphertext, credentials_iv, credentials_tag, wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f703', '00000000-0000-4000-8000-00000000f701', '00000000-0000-4000-8000-00000000f702', 'trendyol', 'Prova Mağaza', decode('00', 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), decode(repeat('00', 32), 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), 'k1', '{}', now());
INSERT INTO channel_questions (id, tenant_id, company_id, channel_account_id, channel, external_id, status, question_text, asked_at)
  VALUES ('00000000-0000-4000-8000-00000000f704', '00000000-0000-4000-8000-00000000f701', '00000000-0000-4000-8000-00000000f702', '00000000-0000-4000-8000-00000000f703', 'trendyol', '999001', 'WAITING', 'Bu ürünün garantisi var mı?', now());
COMMIT;
