-- IMP-02 asynchronous product import: import_jobs (state, resume cursor and row errors of
-- every import). The CSV is kept here so the queue job carries only the row id.
-- Additive only. Undo: down.sql. Generated with `prisma migrate diff`, CHECKs and grants by hand.

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "created_by" UUID NOT NULL,
    "csv" TEXT NOT NULL,
    "run_token" VARCHAR(64),
    "lease" UUID,
    "lease_until" TIMESTAMPTZ,
    "total" INTEGER NOT NULL,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "error_code" VARCHAR(80),
    "queued_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_jobs_tenant_id_company_id_queued_at_idx" ON "import_jobs"("tenant_id", "company_id", "queued_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "import_jobs_tenant_id_id_key" ON "import_jobs"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_tenant_id_company_id_fkey" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One queued or running import per company (closes the check-then-insert race).
CREATE UNIQUE INDEX "import_jobs_one_active_per_company" ON "import_jobs"("tenant_id", "company_id") WHERE "status" IN ('queued', 'running');

-- SQL-only CHECKs ------------------------------------------------------------------
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_kind_known" CHECK ("kind" IN ('products'));
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_status_known" CHECK ("status" IN ('queued', 'running', 'succeeded', 'failed'));
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_csv_size" CHECK (octet_length("csv") <= 2000000);
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_counts" CHECK ("total" >= 0 AND "processed" BETWEEN 0 AND "total" AND "created" >= 0 AND "skipped" >= 0 AND "created" + "skipped" <= "processed");
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_run_token_hex" CHECK ("run_token" IS NULL OR "run_token" ~ '^[0-9a-f]{64}$');
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_error_code_format" CHECK ("error_code" IS NULL OR "error_code" ~ '^[A-Z][A-Z0-9_:]{0,79}$');
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_lease_pair" CHECK (("lease" IS NULL) = ("lease_until" IS NULL));
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_errors_array" CHECK (jsonb_typeof("errors") = 'array');

-- Application role privileges: import history is kept, never deleted by the app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "import_jobs" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "import_jobs" TO tm_app;
  END IF;
END $$;
