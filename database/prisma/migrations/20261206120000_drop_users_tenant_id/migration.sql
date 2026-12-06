-- USR-18, user management phase 2: drop the deprecated users.tenant_id.
-- users.is_active is KEPT: login, refresh, JwtAuthGuard, recovery and account erasure read it
-- to refuse deactivated global users (backend/src/auth/user-state.ts).
-- Deploy order: first the code without User.tenantId (it works with the column present), then this,
-- with no instance of the old code still running (its Prisma client selects tenant_id).
-- Rollback: down.sql restores the column and its values from _mig_snapshot_users, which this
-- migration deliberately keeps; dropping the phase 1 snapshots is a separate, later change.
-- A database where every users.tenant_id is NULL (fresh installs, CI) needs no snapshot.

DO $$
DECLARE _mismatch boolean;
BEGIN
  IF to_regclass('public.tenant_memberships') IS NULL THEN
    RAISE EXCEPTION 'USR-18 durdu: aşama 1 (tenant_memberships) uygulanmamış';
  END IF;
  IF EXISTS (SELECT 1 FROM users u WHERE u.tenant_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM tenant_memberships m WHERE m.user_id = u.id AND m.tenant_id = u.tenant_id)) THEN
    RAISE EXCEPTION 'USR-18 durdu: users.tenant_id üyeliğe karşılık gelmeyen kullanıcı var';
  END IF;
  IF to_regclass('public._mig_snapshot_users') IS NULL THEN
    IF EXISTS (SELECT 1 FROM users WHERE tenant_id IS NOT NULL) THEN
      RAISE EXCEPTION 'USR-18 durdu: _mig_snapshot_users yok, down.sql geri yükleyemez';
    END IF;
  ELSE
    -- Exact restore: every value must equal the snapshot (NULL included).
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM users u LEFT JOIN _mig_snapshot_users s ON s.id = u.id
               WHERE s.tenant_id IS DISTINCT FROM u.tenant_id)'
      INTO STRICT _mismatch;
    IF _mismatch THEN
      RAISE EXCEPTION 'USR-18 durdu: users.tenant_id snapshot ile eşleşmiyor, geri dönüş kayıplı olur';
    END IF;
  END IF;
END $$;

-- Drops users_tenant_id_idx and users_tenant_id_id_key together with the column.
ALTER TABLE "users" DROP COLUMN "tenant_id";
