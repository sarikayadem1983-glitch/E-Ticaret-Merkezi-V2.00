-- CRM-03 post-migration verification (rows: name|t/f|detail).
SELECT 'suppliers_table', (to_regclass('public.suppliers') IS NOT NULL)::text::char, 'table';
SELECT 'suppliers_app_no_delete', (NOT has_table_privilege('tm_app', 'suppliers', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'purchase_orders_table', (to_regclass('public.purchase_orders') IS NOT NULL)::text::char, 'table';
SELECT 'purchase_orders_app_no_delete', (NOT has_table_privilege('tm_app', 'purchase_orders', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'purchase_order_lines_table', (to_regclass('public.purchase_order_lines') IS NOT NULL)::text::char, 'table';
SELECT 'purchase_order_lines_app_no_delete', (NOT has_table_privilege('tm_app', 'purchase_order_lines', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'purchase_receipts_table', (to_regclass('public.purchase_receipts') IS NOT NULL)::text::char, 'table';
SELECT 'purchase_receipts_app_no_delete', (NOT has_table_privilege('tm_app', 'purchase_receipts', 'DELETE'))::text::char, 'app role cannot delete';
SELECT 'purchase_receipts_app_no_update', (NOT has_table_privilege('tm_app', 'purchase_receipts', 'UPDATE'))::text::char, 'receipts are append only';
SELECT 'stock_reference_purchase_receipt', EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_reference_type_known' AND pg_get_constraintdef(oid) LIKE '%purchase_receipt%')::text::char, 'movement reference widened';
