SELECT 'order_cargo_columns', (count(*) = 3)::text::char, 'nullable order cargo columns'
FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders'
AND column_name IN ('cargo_provider','tracking_no','tracking_url') AND is_nullable = 'YES';
SELECT 'order_cargo_check', EXISTS (SELECT 1 FROM pg_constraint
WHERE conrelid = 'orders'::regclass AND conname = 'orders_cargo_valid')::text::char,
'tracking number pattern and https tracking url';
