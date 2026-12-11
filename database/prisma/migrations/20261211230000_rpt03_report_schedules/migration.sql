-- RPT-03: scheduled email reports restricted to authorized tenant members.
-- Additive only. Undo: down.sql.

CREATE TABLE "report_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID,
    "report_type" VARCHAR(20) NOT NULL,
    "format" VARCHAR(10) NOT NULL,
    "cadence" VARCHAR(20) NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_sent_at" TIMESTAMPTZ,
    "next_run_at" TIMESTAMPTZ NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_tenant_id_recipient_user_id_fkey"
    FOREIGN KEY ("tenant_id", "recipient_user_id") REFERENCES "tenant_memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_report_type_valid"
    CHECK ("report_type" IN ('sales', 'stock'));

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_format_valid"
    CHECK ("format" IN ('xlsx', 'pdf'));

ALTER TABLE "report_schedules"
    ADD CONSTRAINT "report_schedules_cadence_valid"
    CHECK ("cadence" IN ('daily', 'weekly', 'monthly'));

CREATE INDEX "report_schedules_tenant_id_is_active_next_run_at_idx"
    ON "report_schedules"("tenant_id", "is_active", "next_run_at");

-- Application role privileges: schedules are deactivated, never hard-deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "report_schedules" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "report_schedules" TO tm_app;
  END IF;
END $$;
