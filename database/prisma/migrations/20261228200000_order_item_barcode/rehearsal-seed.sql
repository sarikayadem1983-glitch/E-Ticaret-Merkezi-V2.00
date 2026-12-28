-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fd01', 'rehearsal-order-item-barcode', 'rehearsal-order-item-barcode-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fd02', '00000000-0000-4000-8000-00000000fd01', 'Prova Sipariş Barkodu A.Ş.', '9000000036', 'Kadıköy', 'Moda Cad. No: 4', 'Kadıköy', 'İstanbul', now());
INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fd03', '00000000-0000-4000-8000-00000000fd01', '00000000-0000-4000-8000-00000000fd02', 'trendyol', 'created', 'TRY', 100.00, 100.00, now(), now());
INSERT INTO order_items (id, tenant_id, company_id, order_id, sku, barcode, name, quantity, unit_price, line_total, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fd04', '00000000-0000-4000-8000-00000000fd01', '00000000-0000-4000-8000-00000000fd02', '00000000-0000-4000-8000-00000000fd03', '8690000000001', '8690000000001', 'Prova Ürün', 1, 100.00, 100.00, now());
COMMIT;
