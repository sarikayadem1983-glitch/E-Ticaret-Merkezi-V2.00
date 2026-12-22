SELECT 'new_table',
       count(*) = 1,
       count(*)::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'channel_buybox';

SELECT 'order_check',
       (SELECT count(*) FROM pg_constraint WHERE conname = 'channel_buybox_order_positive') = 1,
       'channel_buybox_order_positive';

SELECT 'price_checks',
       (SELECT count(*) FROM pg_constraint WHERE conname IN (
         'channel_buybox_price_positive',
         'channel_buybox_second_price_positive',
         'channel_buybox_third_price_positive'
       )) = 3,
       'positive price checks';

SELECT 'unique_index',
       (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'channel_buybox_tenant_id_channel_account_id_variant_id_key') = 1,
       'channel_buybox_tenant_id_channel_account_id_variant_id_key';

SELECT 'list_index',
       (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'channel_buybox_tenant_id_company_id_buybox_order_idx') = 1,
       'channel_buybox_tenant_id_company_id_buybox_order_idx';

SELECT 'table_starts_empty',
       (SELECT count(*) FROM channel_buybox) = 0,
       'no rows';

SELECT 'no_delete_for_app_role',
       NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app')
         OR NOT has_table_privilege('tm_app', 'public.channel_buybox', 'DELETE'),
       'channel_buybox';
