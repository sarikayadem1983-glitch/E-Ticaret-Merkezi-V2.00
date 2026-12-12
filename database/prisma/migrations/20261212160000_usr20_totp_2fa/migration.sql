-- USR-20: two-factor authentication (TOTP) and single-use recovery codes, plus tenant admin 2FA policy.
-- Additive only; existing users stay totp_enabled=false and existing tenants stay require_2fa_for_admins=false.
-- Undo: down.sql.

-- AlterTable users
ALTER TABLE "users"
    ADD COLUMN "totp_secret_encrypted" TEXT,
    ADD COLUMN "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "totp_verified_at" TIMESTAMPTZ,
    ADD COLUMN "totp_last_used_step" BIGINT;

-- AlterTable tenants
ALTER TABLE "tenants"
    ADD COLUMN "require_2fa_for_admins" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable user_recovery_codes (global per-user table; only HMAC-SHA256 hex digests stored)
CREATE TABLE "user_recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_recovery_codes_user_id_idx" ON "user_recovery_codes"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_recovery_codes_user_id_code_hash_key" ON "user_recovery_codes"("user_id", "code_hash");

-- AddForeignKey
ALTER TABLE "user_recovery_codes"
    ADD CONSTRAINT "user_recovery_codes_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- SQL-only CHECKs ------------------------------------------------------------------
ALTER TABLE "user_recovery_codes"
    ADD CONSTRAINT "user_recovery_codes_hash_format" CHECK ("code_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "users"
    ADD CONSTRAINT "users_totp_enabled_requires_secret"
    CHECK (NOT "totp_enabled" OR "totp_secret_encrypted" IS NOT NULL);

-- Application role privileges ------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "user_recovery_codes" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user_recovery_codes" TO tm_app;
  END IF;
END $$;
