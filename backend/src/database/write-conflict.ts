import { Prisma } from '../generated/prisma/client.js';

/**
 * True when Postgres aborted a transaction because of a concurrent write: a
 * serialization failure (40001) or a deadlock (40P01). Prisma reports it either as
 * P2034, or (Prisma 7 driver adapter, depending on where it surfaces) as a
 * `DriverAdapterError` whose cause has kind `TransactionWriteConflict`. The whole
 * transaction was rolled back, so running it again is safe.
 */
export function isWriteConflict(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2034'
  )
    return true;
  let e: unknown = error;
  for (let depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
    const o = e as { name?: unknown; kind?: unknown; cause?: unknown };
    if (o.kind === 'TransactionWriteConflict') return true;
    e = o.cause;
  }
  return false;
}
