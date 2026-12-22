-- Channel questions: marketplace customer Q&A synced read-only from channels.
-- Purely additive: one new table, no change to existing tables or data.
-- KVKK data minimization: customer identifiers and usernames are never stored.

CREATE TABLE "channel_questions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel_account_id" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "external_id" VARCHAR(40) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "question_text" TEXT NOT NULL,
    "product_name" VARCHAR(500),
    "product_ref" VARCHAR(120),
    "product_url" VARCHAR(1000),
    "answer_text" TEXT,
    "asked_at" TIMESTAMPTZ NOT NULL,
    "answered_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_questions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "channel_questions_status_valid" CHECK ("status" IN ('WAITING', 'ANSWERED', 'REPORTED', 'REJECTED', 'UNANSWERED'))
);

CREATE UNIQUE INDEX "channel_questions_tenant_id_channel_account_id_external_id_key"
    ON "channel_questions"("tenant_id", "channel_account_id", "external_id");

CREATE INDEX "channel_questions_tenant_id_company_id_status_asked_at_idx"
    ON "channel_questions"("tenant_id", "company_id", "status", "asked_at" DESC);

ALTER TABLE "channel_questions"
    ADD CONSTRAINT "channel_questions_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "channel_questions"
    ADD CONSTRAINT "channel_questions_tenant_id_company_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "channel_questions"
    ADD CONSTRAINT "channel_questions_tenant_id_company_id_channel_account_id_fkey"
    FOREIGN KEY ("tenant_id", "company_id", "channel_account_id") REFERENCES "channel_accounts"("tenant_id", "company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "channel_questions" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "channel_questions" TO tm_app;
  END IF;
END $$;
