import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(
  import.meta.dirname,
  '../../../database/prisma/migrations/20261206120000_drop_users_tenant_id',
);

/** SQL statements only: comments are dropped so they cannot hide a match. */
const statements = (file: string) =>
  readFileSync(join(DIR, file), 'utf8')
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');

describe('USR-18 phase 2 migration', () => {
  it('drops users.tenant_id', () => {
    expect(statements('migration.sql')).toMatch(/DROP COLUMN "tenant_id"/);
  });

  it('keeps users.is_active, which login, refresh and JwtAuthGuard read', () => {
    expect(statements('migration.sql')).not.toMatch(/is_active/i);
    expect(statements('down.sql')).not.toMatch(/is_active/i);
  });

  it('keeps the phase 1 snapshot that down.sql restores from', () => {
    expect(statements('migration.sql')).not.toMatch(/DROP TABLE/i);
    expect(statements('down.sql')).toMatch(/_mig_snapshot_users/);
    expect(statements('migration.sql')).toMatch(
      /to_regclass\('public\._mig_snapshot_users'\)/,
    );
  });
});
