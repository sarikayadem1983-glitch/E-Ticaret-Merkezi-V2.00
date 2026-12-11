-- SUB-03 rollback. Refuses to drop tables if they hold live rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_webhook_events') THEN
    IF (SELECT count(*) FROM "payment_webhook_events") > 0 THEN
      RAISE EXCEPTION 'payment_webhook_events is not empty; refusing rollback';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_checkout_sessions') THEN
    IF (SELECT count(*) FROM "payment_checkout_sessions") > 0 THEN
      RAISE EXCEPTION 'payment_checkout_sessions is not empty; refusing rollback';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'subscriptions') THEN
    IF (SELECT count(*) FROM "subscriptions") > 0 THEN
      RAISE EXCEPTION 'subscriptions is not empty; refusing rollback';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS "payment_webhook_events";
DROP TABLE IF EXISTS "payment_checkout_sessions";
DROP TABLE IF EXISTS "subscriptions";
