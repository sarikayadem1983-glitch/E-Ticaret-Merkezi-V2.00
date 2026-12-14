import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * runAsSystem disables tenant filtering. Every caller is listed here on purpose:
 * adding one must fail this test and go through code review.
 */
const ALLOWED = new Set([
  'access/access.repository.ts',
  // OPS-05: own-account erasure transaction; every query filters by the caller's user id.
  'auth/account-privacy.service.ts',
  'auth/accounts.service.ts',
  'auth/auth.service.ts',
  // USR-20: global User 2FA fields, recovery codes and cross-tenant admin 2FA policy lookup (all filtered by user id).
  'auth/two-factor.service.ts',
  // R-30: operator key rotation lists store ids; each store is re-wrapped in its own context.
  'channels/rewrap-keys.ts',
  'database/database-role.check.ts',
  // R-31: one constant SET LOCAL enable_seqscan = off; reads and writes no rows.
  'database/prefer-index-scans.ts',
  'health/health.service.ts',
  // INV-02: stock_* SQL functions filter by the tenant id passed in.
  'inventory/inventory.repository.ts',
  'invitations/invitations.repository.ts',
  // OPS-02: platform-wide sync job counts for metrics and alerts; numbers only.
  'sync/sync-stats.service.ts',
  'memberships/memberships.repository.ts',
  // SUB-03: resolves verified webhook providerSessionId -> tenantId before binding TenantContext.run(tenantId).
  'payments/billing.service.ts',
  // OPS-04: platform tables are global; platform routes never carry a tenant.
  'platform/platform-admin.service.ts',
  // OPS-04: operator store list (tenants table only); everything else runs per tenant.
  'platform/platform-stores.service.ts',
  // OPS-04: the operator's own grant list and grant-to-store lookup; store data is read per tenant.
  'platform/support-access.service.ts',
  // OPS-04: one constant SET TRANSACTION READ ONLY, no rows.
  'database/read-only-transaction.ts',
  // USR-19: users and tokens are global; every query filters by user id or token hash.
  'recovery/recovery.service.ts',
]);

const SRC = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === 'generated' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

describe('TenantContext.runAsSystem allowlist', () => {
  it('is only called from reviewed files', () => {
    const callers = sourceFiles(SRC)
      .filter((file) => !file.endsWith(join('tenancy', 'tenant-context.ts')))
      .filter((file) => readFileSync(file, 'utf8').includes('runAsSystem('))
      .map((file) => relative(SRC, file).replaceAll('\\', '/'));

    expect(callers.filter((file) => !ALLOWED.has(file))).toEqual([]);
  });
});
