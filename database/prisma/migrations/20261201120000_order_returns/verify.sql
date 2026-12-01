SELECT 'order_returns_table', (to_regclass('public.order_returns') IS NOT NULL)::text::char, 'return requests table';
SELECT 'order_return_items_table', (to_regclass('public.order_return_items') IS NOT NULL)::text::char, 'return lines table';
SELECT 'order_returns_decision_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'order_returns'::regclass AND conname = 'order_returns_decision_valid')::text::char, 'decision fields consistent';
SELECT 'order_return_items_quantity_check', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'order_return_items'::regclass AND conname = 'order_return_items_quantity_valid')::text::char, 'line quantities bounded';
SELECT 'order_returns_app_no_delete', (NOT has_table_privilege('tm_app', 'order_returns', 'DELETE'))::text::char, 'app role cannot delete returns';
SELECT 'order_return_items_app_no_delete', (NOT has_table_privilege('tm_app', 'order_return_items', 'DELETE'))::text::char, 'app role cannot delete return lines';
