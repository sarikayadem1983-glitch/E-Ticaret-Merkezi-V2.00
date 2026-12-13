-- OPS-06: load-test data for ONE empty test tenant. Superuser, tm_e2e_perf only.
-- psql -v tenant=<uuid> -v company=<uuid> -v orders=50000 -v variants=5000
\set ON_ERROR_STOP on
SELECT current_database() ~ '^tm_e2e' AS safe \gset
\if :safe
\else
  \warn 'refusing: not a tm_e2e* database'
  \quit
\endif
BEGIN;
CREATE TEMP TABLE v ON COMMIT DROP AS
  SELECT i, gen_random_uuid() AS product_id, gen_random_uuid() AS variant_id
  FROM generate_series(1, :variants) i;
INSERT INTO products (id, tenant_id, company_id, name, updated_at)
  SELECT product_id, :'tenant', :'company', 'Ürün ' || i, now() FROM v;
INSERT INTO product_variants (id, tenant_id, company_id, product_id, sku, purchase_cost, cost_currency, purchase_cost_updated_at, updated_at)
  SELECT variant_id, :'tenant', :'company', product_id, 'PERF-' || i, 40, 'TRY', now(), now() FROM v;
INSERT INTO warehouses (id, tenant_id, company_id, name, is_default, updated_at)
  VALUES (gen_random_uuid(), :'tenant', :'company', 'Perf depo', true, now());
INSERT INTO stock_levels (id, tenant_id, company_id, warehouse_id, variant_id, on_hand, reserved, updated_at)
  SELECT gen_random_uuid(), :'tenant', :'company', w.id, v.variant_id, v.i % 50, 0, now()
  FROM v CROSS JOIN warehouses w WHERE w.tenant_id = :'tenant';
INSERT INTO stock_movements (id, tenant_id, company_id, warehouse_id, variant_id, quantity, reason, created_at)
  SELECT gen_random_uuid(), :'tenant', :'company', w.id, v.variant_id, 100, 'opening', now() - interval '100 days'
  FROM v CROSS JOIN warehouses w WHERE w.tenant_id = :'tenant';
CREATE TEMP TABLE o ON COMMIT DROP AS
  SELECT i, gen_random_uuid() AS id FROM generate_series(1, :orders) i;
ANALYZE v;
ANALYZE o;
INSERT INTO orders (id, tenant_id, company_id, channel, external_order_no, status, currency, subtotal, total, ordered_at, updated_at)
  SELECT id, :'tenant', :'company', (ARRAY['manual','trendyol','hepsiburada'])[1 + i % 3], 'PERF-' || i,
         (ARRAY['created','picking','shipped','delivered','delivered','cancelled','returned'])[1 + i % 7],
         'TRY', 300, 300, now() - (i % 90) * interval '1 day' - (i % 1440) * interval '1 minute', now()
  FROM o;
-- The FK checks below would scan the just-filled tables without fresh statistics.
ANALYZE products;
ANALYZE product_variants;
ANALYZE orders;
INSERT INTO order_items (id, tenant_id, company_id, order_id, variant_id, sku, name, quantity, unit_price, vat_rate, line_total, updated_at)
  SELECT gen_random_uuid(), :'tenant', :'company', o.id, v.variant_id, 'PERF-' || v.i, 'Ürün ' || v.i, 1 + n, 100, 20, 100 * (1 + n), now()
  FROM o CROSS JOIN generate_series(0, 1) n JOIN v ON v.i = 1 + ((o.i * 7 + n * 13) % :variants);
COMMIT;
ANALYZE;
