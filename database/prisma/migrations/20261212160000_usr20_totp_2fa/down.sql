-- Undo of 20261212160000_usr20_totp_2fa. Run as tm_migrator, then remove the row from
-- _prisma_migrations. Drops 2FA columns and recovery codes table.

BEGIN;
DROP TABLE IF EXISTS "user_recovery_codes";
ALTER TABLE "users"
    DROP CONSTRAINT IF EXISTS "users_totp_enabled_requires_secret",
    DROP COLUMN IF EXISTS "totp_last_used_step",
    DROP COLUMN IF EXISTS "totp_verified_at",
    DROP COLUMN IF EXISTS "totp_enabled",
    DROP COLUMN IF EXISTS "totp_secret_encrypted";
ALTER TABLE "tenants"
    DROP COLUMN IF EXISTS "require_2fa_for_admins";
COMMIT;
