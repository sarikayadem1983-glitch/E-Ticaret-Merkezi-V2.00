-- CMP-01 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('campaigns', 'campaign_items')) AS tables_present,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('campaigns_channel_format', 'campaigns_status_valid', 'campaigns_discount_type_valid', 'campaigns_discount_value_positive', 'campaigns_date_range_valid', 'campaign_items_amounts_valid')) AS check_constraints_present,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('campaigns_tenant_id_id_key', 'campaign_items_tenant_id_campaign_id_variant_id_key')) AS unique_indexes_present;
