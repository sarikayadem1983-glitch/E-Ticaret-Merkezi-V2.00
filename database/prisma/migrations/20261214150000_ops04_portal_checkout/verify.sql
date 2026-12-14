SELECT 'modules_column_not_null',
       count(*) = 1,
       'payment_checkout_sessions.modules'
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'payment_checkout_sessions'
  AND column_name = 'modules'
  AND is_nullable = 'NO';

SELECT 'existing_sessions_stay_plan_sessions',
       count(*) = 0,
       count(*)::text
FROM "payment_checkout_sessions"
WHERE cardinality("modules") > 0;
