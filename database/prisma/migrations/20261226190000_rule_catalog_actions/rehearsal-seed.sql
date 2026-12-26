-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fb01', 'rehearsal-rule-catalog', 'rehearsal-rule-catalog-tenant', now());
INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
  VALUES ('00000000-0000-4000-8000-00000000fb02', '00000000-0000-4000-8000-00000000fb01', 'Prova Katalog Kural A.Ş.', '9000000035', 'Kadıköy', 'Moda Cad. No: 3', 'Kadıköy', 'İstanbul', now());
INSERT INTO rule_engine_rules (id, tenant_id, name, category, is_active, priority, conditions_json, actions_json, updated_at)
  VALUES (
    '00000000-0000-4000-8000-00000000fb03',
    '00000000-0000-4000-8000-00000000fb01',
    'Prova Kritik Stok',
    'CATALOG',
    true,
    4,
    '[{"field":"atp_stock","operator":"<","value":5}]'::jsonb,
    '[{"type":"RAISE_PRICE_PERCENT","value":10},{"type":"ADD_TITLE_SUFFIX","value":"Son Ürünler"}]'::jsonb,
    now()
  );
INSERT INTO automation_rules (id, tenant_id, company_id, name, channel, stock_operator, stock_threshold, percent, is_active, created_by, source_rule_id, stock_basis, updated_at)
  VALUES (
    '00000000-0000-4000-8000-00000000fb04',
    '00000000-0000-4000-8000-00000000fb01',
    '00000000-0000-4000-8000-00000000fb02',
    'Prova Kritik Stok',
    'trendyol',
    'lte',
    4,
    10.00,
    true,
    '00000000-0000-4000-8000-00000000fb09',
    '00000000-0000-4000-8000-00000000fb03',
    'atp',
    now()
  );
INSERT INTO products (id, tenant_id, company_id, name, title_suffix, title_suffix_rule_id, updated_at)
  VALUES (
    '00000000-0000-4000-8000-00000000fb05',
    '00000000-0000-4000-8000-00000000fb01',
    '00000000-0000-4000-8000-00000000fb02',
    'Prova Ürün',
    'Son Ürünler',
    '00000000-0000-4000-8000-00000000fb03',
    now()
  );
COMMIT;
