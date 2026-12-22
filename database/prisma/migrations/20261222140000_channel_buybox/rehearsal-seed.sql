-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f801', 'rehearsal-buybox', 'rehearsal-buybox-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f802', '00000000-0000-4000-8000-00000000f801', 'Prova Buybox A.Ş.', '9000000018', 'Kadıköy', 'Moda Cad. No: 1', 'Kadıköy', 'İstanbul', now());
INSERT INTO products (id, tenant_id, company_id, name, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f803', '00000000-0000-4000-8000-00000000f801', '00000000-0000-4000-8000-00000000f802', 'Prova Ürün', now());
INSERT INTO product_variants (id, tenant_id, company_id, product_id, sku, barcode, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f804', '00000000-0000-4000-8000-00000000f801', '00000000-0000-4000-8000-00000000f802', '00000000-0000-4000-8000-00000000f803', 'SKU-REH-BB-1', '8690000000801', now());
INSERT INTO channel_accounts (id, tenant_id, company_id, channel, name, credentials_ciphertext, credentials_iv, credentials_tag, wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000f805', '00000000-0000-4000-8000-00000000f801', '00000000-0000-4000-8000-00000000f802', 'trendyol', 'Prova Buybox Mağaza', decode('00', 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), decode(repeat('00', 32), 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), 'k1', '{}', now());
INSERT INTO channel_buybox (id, tenant_id, company_id, channel_account_id, channel, variant_id, barcode, buybox_order, buybox_price, has_multiple_seller, checked_at)
  VALUES ('00000000-0000-4000-8000-00000000f806', '00000000-0000-4000-8000-00000000f801', '00000000-0000-4000-8000-00000000f802', '00000000-0000-4000-8000-00000000f805', 'trendyol', '00000000-0000-4000-8000-00000000f804', '8690000000801', 1, 199.90, true, now());
COMMIT;
