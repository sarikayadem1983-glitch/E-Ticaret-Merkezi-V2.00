-- DSH-03 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
     AND table_name IN ('notifications', 'notification_preferences')) AS tables_present,
  (SELECT count(*) FROM pg_indexes WHERE indexname = 'notifications_tenant_id_user_id_dedupe_key_key') AS dedupe_index_present;
