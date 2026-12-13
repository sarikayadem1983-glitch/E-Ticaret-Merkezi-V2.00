-- OPS-04 stage 2: portals switched per store. Additive only; no row = access as before. Undo: down.sql.

CREATE TABLE "tenant_modules" (
    "tenant_id" UUID NOT NULL,
    "module" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "period_end" TIMESTAMPTZ,
    "reason" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tenant_modules_pkey" PRIMARY KEY ("tenant_id", "module"),
    CONSTRAINT "tenant_modules_status_known"
      CHECK ("status" IN ('pending_payment', 'active', 'disabled', 'ended'))
);

ALTER TABLE "tenant_modules"
    ADD CONSTRAINT "tenant_modules_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A portal is closed, never deleted, by the application.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "tenant_modules" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "tenant_modules" TO tm_app;
  END IF;
END $$;
