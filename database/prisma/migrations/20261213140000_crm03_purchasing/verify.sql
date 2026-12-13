-- CRM-03 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
     AND table_name IN ('suppliers', 'purchase_orders', 'purchase_order_lines', 'purchase_receipts')) AS tables_present,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'stock_movements_reference_type_known'
     AND pg_get_constraintdef(oid) LIKE '%purchase_receipt%') AS reference_type_widened;
