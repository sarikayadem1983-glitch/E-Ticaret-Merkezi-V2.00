-- USR-20 post-migration verification (every check must return t).
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'totp_secret_encrypted'
  ) AS users_totp_secret_col,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'totp_enabled'
  ) AS users_totp_enabled_col,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'totp_last_used_step'
  ) AS users_totp_step_col,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'require_2fa_for_admins'
  ) AS tenants_require_2fa_col,
  EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'user_recovery_codes'
  ) AS recovery_codes_table,
  (SELECT count(*) = 2 FROM pg_constraint
   WHERE conname IN ('user_recovery_codes_hash_format', 'users_totp_enabled_requires_secret')
  ) AS check_constraints_present;
