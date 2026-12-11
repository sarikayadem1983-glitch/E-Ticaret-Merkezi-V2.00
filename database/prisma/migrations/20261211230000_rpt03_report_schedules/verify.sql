-- RPT-03 post-migration verification.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'report_schedules') AS tables_present,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('report_schedules_report_type_valid', 'report_schedules_format_valid', 'report_schedules_cadence_valid')) AS check_constraints_present;
