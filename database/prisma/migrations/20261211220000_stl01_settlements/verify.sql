-- STL-01 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'settlement_items') AS tables_present,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('settlement_items_channel_valid', 'settlement_items_transaction_type_valid')) AS check_constraints_present,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'settlement_items_tenant_id_channel_external_settlement_id_key') AS unique_index_present;
