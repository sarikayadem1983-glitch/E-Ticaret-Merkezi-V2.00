-- OPS-04 stage 4 rollback. Refuses to drop what a portal payment bought.
-- One transaction: a refusal also cancels the statements after it.
BEGIN;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payment_checkout_sessions'
      AND column_name = 'modules'
  ) AND EXISTS (
    SELECT 1 FROM "payment_checkout_sessions" WHERE cardinality("modules") > 0
  ) THEN
    RAISE EXCEPTION 'portal checkout sessions exist; refusing rollback';
  END IF;
END $$;

ALTER TABLE "payment_checkout_sessions" DROP COLUMN IF EXISTS "modules";
COMMIT;
