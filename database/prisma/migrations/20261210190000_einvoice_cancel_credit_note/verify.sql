SELECT 'einvoice_eft03_columns', (count(*) = 3)::text::char, 'invoice_type, credit_note_of_id, cancel_reason'
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'e_invoices'
  AND column_name IN ('invoice_type', 'credit_note_of_id', 'cancel_reason');

SELECT 'einvoice_credit_note_check', EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conrelid = 'e_invoices'::regclass AND conname = 'e_invoices_credit_note_consistent'
)::text::char, 'SATIS vs IADE consistency';

SELECT 'einvoice_credit_note_live_unique', EXISTS (
  SELECT 1 FROM pg_indexes WHERE indexname = 'e_invoices_credit_note_live_key'
)::text::char, 'one live credit note per original invoice';

SELECT 'einvoice_app_still_no_delete', (NOT has_table_privilege('tm_app', 'e_invoices', 'DELETE'))::text::char,
  'tm_app still cannot delete e_invoices';
