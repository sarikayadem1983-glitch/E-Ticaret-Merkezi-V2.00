-- OPS-04 stage 5: store-approved, time-limited, read-only support access. Additive only. Undo: down.sql.

CREATE TABLE "support_access_grants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "decided_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_access_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_access_grants_status_known"
      CHECK ("status" IN ('pending', 'approved', 'rejected', 'revoked')),
    CONSTRAINT "support_access_grants_minutes_range"
      CHECK ("minutes" BETWEEN 1 AND 240),
    -- An approval without an end would be access without a limit.
    CONSTRAINT "support_access_grants_approved_has_end"
      CHECK ("status" <> 'approved' OR ("approved_at" IS NOT NULL AND "expires_at" IS NOT NULL))
);

CREATE INDEX "support_access_grants_tenant_id_created_at_idx"
    ON "support_access_grants"("tenant_id", "created_at" DESC);
CREATE INDEX "support_access_grants_admin_id_created_at_idx"
    ON "support_access_grants"("admin_id", "created_at" DESC);

ALTER TABLE "support_access_grants"
    ADD CONSTRAINT "support_access_grants_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A grant is history: it is closed, never deleted, by the application.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "support_access_grants" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "support_access_grants" TO tm_app;
  END IF;
END $$;
