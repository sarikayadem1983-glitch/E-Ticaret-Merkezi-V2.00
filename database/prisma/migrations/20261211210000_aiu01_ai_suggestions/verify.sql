-- AIU-01 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('ai_product_suggestions', 'ai_usage_ledger')) AS tables_present,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('ai_product_suggestions_status_valid', 'ai_product_suggestions_tokens_non_negative', 'ai_usage_ledger_period_format', 'ai_usage_ledger_counts_non_negative')) AS check_constraints_present;
