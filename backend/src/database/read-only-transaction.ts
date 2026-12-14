import { TenantContext } from '../tenancy/tenant-context.js';
import type { PrismaTx } from './prisma.types.js';

/**
 * OPS-04: makes the database refuse every write for the rest of this
 * transaction. Must be its first statement.
 *
 * Raw SQL is refused in tenant context. This one constant statement reads and
 * writes no rows and takes no input, so it runs as system. Keep this file to
 * exactly this statement: it is on the runAsSystem allowlist.
 */
export async function setTransactionReadOnly(tx: PrismaTx): Promise<void> {
  await TenantContext.runAsSystem(
    () => tx.$executeRaw`SET TRANSACTION READ ONLY`,
  );
}
