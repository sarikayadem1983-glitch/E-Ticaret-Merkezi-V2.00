SELECT 'claim_item_entity', (pg_get_constraintdef(oid) LIKE '%claim_item%')::text::char, 'external refs accept claim items'
FROM pg_constraint WHERE conrelid = 'channel_external_refs'::regclass AND conname = 'channel_external_refs_entity_type_known';
SELECT 'stock_return_fn', EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'stock_return' AND prosecdef)::text::char,
'security definer return function';
