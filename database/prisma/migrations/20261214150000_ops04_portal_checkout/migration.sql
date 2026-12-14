-- OPS-04 stage 4: a checkout session may buy portals instead of a plan.
ALTER TABLE "payment_checkout_sessions"
    ADD COLUMN "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
