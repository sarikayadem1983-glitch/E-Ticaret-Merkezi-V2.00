-- Ledger entries rollback. Refuses to drop the table while it holds rows the owner entered.
DO $$
BEGIN
  IF to_regclass('public.ledger_entries') IS NOT NULL AND (SELECT count(*) FROM "ledger_entries") > 0 THEN
    RAISE EXCEPTION 'ledger_entries is not empty; refusing rollback';
  END IF;
END $$;

DROP TABLE IF EXISTS "ledger_entries";
