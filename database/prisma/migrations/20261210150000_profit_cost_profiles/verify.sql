SELECT 'variant_desi_column', (count(*) = 1)::text::char, 'nullable desi column on product_variants'
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'product_variants' AND column_name = 'desi' AND is_nullable = 'YES';

SELECT 'variant_desi_check', EXISTS (
  SELECT 1 FROM pg_constraint WHERE conrelid = 'product_variants'::regclass AND conname = 'product_variants_desi_valid'
)::text::char, 'nonnegative desi constraint';

SELECT 'profit_tables_exist', (
  to_regclass('public.cost_profiles') IS NOT NULL
  AND to_regclass('public.shipping_brackets') IS NOT NULL
  AND to_regclass('public.category_commissions') IS NOT NULL
  AND to_regclass('public.listing_cost_overrides') IS NOT NULL
)::text::char, 'all 4 profit tables exist';

SELECT 'profit_partial_uniques', (count(*) = 3)::text::char, 'active partial unique indexes'
FROM pg_indexes
WHERE indexname IN (
  'cost_profiles_active_version_key',
  'category_commissions_active_key',
  'listing_cost_overrides_active_key'
);

SELECT 'profit_app_no_delete_main', (
  NOT has_table_privilege('tm_app', 'cost_profiles', 'DELETE')
  AND NOT has_table_privilege('tm_app', 'category_commissions', 'DELETE')
  AND NOT has_table_privilege('tm_app', 'listing_cost_overrides', 'DELETE')
)::text::char, 'tm_app cannot hard-delete main profit tables';

SELECT 'shipping_brackets_app_rw', (
  has_table_privilege('tm_app', 'shipping_brackets', 'SELECT')
  AND has_table_privilege('tm_app', 'shipping_brackets', 'INSERT')
  AND has_table_privilege('tm_app', 'shipping_brackets', 'DELETE')
)::text::char, 'tm_app can replace shipping brackets';
