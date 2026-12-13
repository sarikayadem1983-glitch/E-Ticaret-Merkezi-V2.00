-- DSH-03 rollback. Refuses to drop tables that hold live rows.
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL AND (SELECT count(*) FROM "notifications") > 0 THEN
    RAISE EXCEPTION 'notifications is not empty; refusing rollback';
  END IF;
  IF to_regclass('public.notification_preferences') IS NOT NULL AND (SELECT count(*) FROM "notification_preferences") > 0 THEN
    RAISE EXCEPTION 'notification_preferences is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "notification_preferences";
DROP TABLE IF EXISTS "notifications";
