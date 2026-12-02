import { TenantContext } from '../tenancy/tenant-context.js';
import type { PrismaTx } from './prisma.types.js';

/**
 * R-31: a sequential scan under SERIALIZABLE takes a predicate lock on the whole
 * relation, so on small tables (CI, a fresh tenant) writes of unrelated tenants
 * abort each other and exhaust the retries. Postgres advises encouraging index
 * scans ("A sequential scan will always necessitate a relation-level predicate
 * lock"). SET LOCAL lasts only for the current transaction; isolation is unchanged.
 *
 * Raw SQL is refused in tenant context. This one constant statement reads and
 * writes no rows and takes no input, so it runs as system. Keep this file to
 * exactly this statement: it is on the runAsSystem allowlist.
 */
export async function preferIndexScans(tx: PrismaTx): Promise<void> {
  await TenantContext.runAsSystem(
    () => tx.$executeRaw`SET LOCAL enable_seqscan = off`,
  );
}
