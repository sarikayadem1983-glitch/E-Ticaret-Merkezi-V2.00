SELECT 'automation_rules_catalog_columns',
       (
         SELECT count(*) = 2
         FROM pg_attribute
         WHERE attrelid = 'public.automation_rules'::regclass
           AND NOT attisdropped
           AND (
             (attname = 'source_rule_id' AND NOT attnotnull AND format_type(atttypid, atttypmod) = 'uuid')
             OR (attname = 'stock_basis' AND attnotnull AND format_type(atttypid, atttypmod) = 'character varying(10)')
           )
       ),
       'automation_rules.source_rule_id (uuid, nullable) and stock_basis (varchar 10, not null) exist';

SELECT 'automation_rules_stock_basis_check',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'automation_rules_stock_basis_known'
           AND conrelid = 'public.automation_rules'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%sellable%'
           AND pg_get_constraintdef(oid) LIKE '%atp%'
       ),
       'automation_rules_stock_basis_known CHECK constraint exists';

SELECT 'automation_rules_source_rule_fk',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'automation_rules_tenant_id_source_rule_id_fkey'
           AND conrelid = 'public.automation_rules'::regclass
           AND contype = 'f'
       ),
       'automation_rules composite FK to rule_engine_rules exists';

SELECT 'automation_rules_source_rule_unique_index',
       to_regclass('public.automation_rules_source_rule_key') IS NOT NULL,
       'automation_rules_source_rule_key partial unique index exists';

SELECT 'products_title_suffix_columns',
       (
         SELECT count(*) = 2
         FROM pg_attribute
         WHERE attrelid = 'public.products'::regclass
           AND NOT attisdropped
           AND NOT attnotnull
           AND (
             (attname = 'title_suffix' AND format_type(atttypid, atttypmod) = 'character varying(40)')
             OR (attname = 'title_suffix_rule_id' AND format_type(atttypid, atttypmod) = 'uuid')
           )
       ),
       'products.title_suffix (varchar 40) and title_suffix_rule_id (uuid) exist and are nullable';

SELECT 'products_title_suffix_check',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'products_title_suffix_valid'
           AND conrelid = 'public.products'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%title_suffix%'
           AND pg_get_constraintdef(oid) LIKE '%title_suffix_rule_id%'
       ),
       'products_title_suffix_valid CHECK constraint exists';

SELECT 'products_title_suffix_fk',
       EXISTS (
         SELECT 1
         FROM pg_constraint
         WHERE conname = 'products_tenant_id_title_suffix_rule_id_fkey'
           AND conrelid = 'public.products'::regclass
           AND contype = 'f'
       ),
       'products composite FK to rule_engine_rules exists';

SELECT 'no_existing_linked_rules',
       (SELECT count(*) FROM "automation_rules" WHERE "source_rule_id" IS NOT NULL) = 0,
       (SELECT count(*)::text FROM "automation_rules" WHERE "source_rule_id" IS NOT NULL);

SELECT 'no_existing_title_suffixes',
       (SELECT count(*) FROM "products" WHERE "title_suffix" IS NOT NULL) = 0,
       (SELECT count(*)::text FROM "products" WHERE "title_suffix" IS NOT NULL);

SELECT 'tm_app_privileges_preserved',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR (
           has_table_privilege('tm_app', 'public.automation_rules', 'SELECT')
           AND has_table_privilege('tm_app', 'public.automation_rules', 'INSERT')
           AND has_table_privilege('tm_app', 'public.automation_rules', 'UPDATE')
           AND NOT has_table_privilege('tm_app', 'public.automation_rules', 'DELETE')
           AND has_table_privilege('tm_app', 'public.products', 'SELECT')
           AND has_table_privilege('tm_app', 'public.products', 'INSERT')
           AND has_table_privilege('tm_app', 'public.products', 'UPDATE')
           AND NOT has_table_privilege('tm_app', 'public.products', 'DELETE')
         ),
       'tm_app has SELECT/INSERT/UPDATE and no DELETE on automation_rules and products';
