-- Test row for the down.sql stop check (throwaway tm_ rehearsal copy only).
BEGIN;
INSERT INTO platform_admins (id, email, password_hash, totp_secret_encrypted, updated_at)
  VALUES ('00000000-0000-4000-8000-000000000f41', 'rehearsal@platform.test', 'x', 'x', now());
COMMIT;
