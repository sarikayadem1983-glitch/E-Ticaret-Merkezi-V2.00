-- SUB-03: subscription billing cycle, idempotent checkout sessions, and webhook deduplication.
-- Additive only. Undo: down.sql.

CREATE TABLE "subscriptions" (
    "tenant_id" UUID NOT NULL,
    "plan_code" VARCHAR(30) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "trial_ends_at" TIMESTAMPTZ,
    "current_period_start" TIMESTAMPTZ NOT NULL,
    "current_period_end" TIMESTAMPTZ NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "failed_payment_count" INTEGER NOT NULL DEFAULT 0,
    "last_payment_error" VARCHAR(200),
    "next_retry_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("tenant_id")
);

ALTER TABLE "subscriptions"
    ADD CONSTRAINT "subscriptions_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "subscriptions"
    ADD CONSTRAINT "subscriptions_status_valid"
    CHECK ("status" IN ('trialing', 'active', 'past_due', 'cancelled'));

ALTER TABLE "subscriptions"
    ADD CONSTRAINT "subscriptions_failed_count_non_negative"
    CHECK ("failed_payment_count" >= 0);

ALTER TABLE "subscriptions"
    ADD CONSTRAINT "subscriptions_period_valid"
    CHECK ("current_period_end" > "current_period_start");

CREATE TABLE "payment_checkout_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "idempotency_key" VARCHAR(100) NOT NULL,
    "provider_session_id" VARCHAR(128) NOT NULL,
    "plan_code" VARCHAR(30) NOT NULL,
    "amount_kurus" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'TRY',
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "provider_payment_id" VARCHAR(128),
    "redirect_url" VARCHAR(2048) NOT NULL,
    "created_by" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payment_checkout_sessions_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "payment_checkout_sessions"
    ADD CONSTRAINT "payment_checkout_sessions_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_checkout_sessions"
    ADD CONSTRAINT "payment_checkout_sessions_status_valid"
    CHECK ("status" IN ('pending', 'succeeded', 'failed'));

ALTER TABLE "payment_checkout_sessions"
    ADD CONSTRAINT "payment_checkout_sessions_amount_positive"
    CHECK ("amount_kurus" > 0);

CREATE UNIQUE INDEX "payment_checkout_sessions_tenant_id_idempotency_key_key"
    ON "payment_checkout_sessions"("tenant_id", "idempotency_key");

CREATE UNIQUE INDEX "payment_checkout_sessions_provider_provider_session_id_key"
    ON "payment_checkout_sessions"("provider", "provider_session_id");

CREATE INDEX "payment_checkout_sessions_tenant_id_created_at_idx"
    ON "payment_checkout_sessions"("tenant_id", "created_at" DESC);

CREATE TABLE "payment_webhook_events" (
    "provider" VARCHAR(30) NOT NULL,
    "event_id" VARCHAR(160) NOT NULL,
    "tenant_id" UUID,
    "session_id" VARCHAR(128) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "amount_kurus" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("provider", "event_id")
);

ALTER TABLE "payment_webhook_events"
    ADD CONSTRAINT "payment_webhook_events_status_valid"
    CHECK ("status" IN ('succeeded', 'failed'));

ALTER TABLE "payment_webhook_events"
    ADD CONSTRAINT "payment_webhook_events_amount_non_negative"
    CHECK ("amount_kurus" >= 0);

CREATE INDEX "payment_webhook_events_tenant_id_processed_at_idx"
    ON "payment_webhook_events"("tenant_id", "processed_at" DESC);

-- Application role privileges: billing/payment records are never deleted by tm_app.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tm_app') THEN
    REVOKE ALL ON "subscriptions" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "subscriptions" TO tm_app;

    REVOKE ALL ON "payment_checkout_sessions" FROM tm_app;
    GRANT SELECT, INSERT, UPDATE ON "payment_checkout_sessions" TO tm_app;

    REVOKE ALL ON "payment_webhook_events" FROM tm_app;
    GRANT SELECT, INSERT ON "payment_webhook_events" TO tm_app;
  END IF;
END $$;
