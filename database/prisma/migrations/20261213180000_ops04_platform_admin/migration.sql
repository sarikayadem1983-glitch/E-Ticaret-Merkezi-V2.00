-- OPS-04 stage 1: platform administrators, separate from store users. Additive only. Undo: down.sql.

CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "totp_secret_encrypted" VARCHAR(255) NOT NULL,
    "totp_last_used_step" BIGINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "auth_version" INTEGER NOT NULL DEFAULT 0,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "platform_admins_email_key" ON "platform_admins"("email");

CREATE TABLE "platform_audit_logs" (
    "id" UUID NOT NULL,
    "admin_id" UUID,
    "action" VARCHAR(60) NOT NULL,
    "detail" JSONB,
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(512),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "platform_audit_logs_created_at_idx" ON "platform_audit_logs"("created_at" DESC);
CREATE INDEX "platform_audit_logs_admin_id_idx" ON "platform_audit_logs"("admin_id");

-- Append-only, like audit_logs: only the table owner's session may purge.
CREATE FUNCTION "platform_audit_logs_immutable"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_setting('app.allow_audit_purge', true) = 'on'
     AND pg_has_role(
           current_user,
           (SELECT relowner FROM pg_class WHERE oid = TG_RELID),
           'MEMBER') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'platform_audit_logs is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

REVOKE ALL ON FUNCTION "platform_audit_logs_immutable"() FROM PUBLIC;

CREATE TRIGGER "platform_audit_logs_no_update_delete"
  BEFORE UPDATE OR DELETE ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "platform_audit_logs_immutable"();

CREATE TRIGGER "platform_audit_logs_no_truncate"
  BEFORE TRUNCATE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "platform_audit_logs_immutable"();

-- Admins are disabled, never deleted by the application.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "platform_admins", "platform_audit_logs" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "platform_admins" TO tm_app;
    GRANT SELECT, INSERT ON "platform_audit_logs" TO tm_app;
  END IF;
END $$;
