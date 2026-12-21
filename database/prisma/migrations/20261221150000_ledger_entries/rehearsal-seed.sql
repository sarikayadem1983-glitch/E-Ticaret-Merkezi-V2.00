-- Test rows for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO tenants (id, name, slug, updated_at) VALUES ('00000000-0000-4000-8000-00000000f602', 'rehearsal-ledger', 'rehearsal-ledger-tenant', now());
INSERT INTO ledger_entries (id, tenant_id, entry_date, description, type, category, amount)
  VALUES ('00000000-0000-4000-8000-00000000f603', '00000000-0000-4000-8000-00000000f602', CURRENT_DATE, 'prova iade kargo', 'EXPENSE', 'RETURN_SHIPPING', 49.90);
COMMIT;
