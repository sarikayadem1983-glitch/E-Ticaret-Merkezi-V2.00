import { ForbiddenException, Logger } from '@nestjs/common';
import type { AccessService } from '../access/access.service.js';
import type { AuthUser } from '../auth/decorators.js';
import type { TenantPrismaClient } from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { isWriteConflict } from '../database/write-conflict.js';
import { mapCatalogError } from './catalog.errors.js';

export const MODULE = 'catalog';

/**
 * Catalog writes run SERIALIZABLE: checks that read other rows (cycle walk,
 * "category not deleted", "category not in use", "not the last variant") and
 * the write that depends on them cannot interleave with a conflicting write
 * (Postgres aborts one; it answers 409 CONCURRENT_UPDATE). Database errors
 * are mapped to stable API errors.
 */
// Postgres takes SERIALIZABLE predicate locks per index page, so unrelated inserts
// (other tenants, other SKUs) can still abort each other under load; CI saw a write
// lose all 5 attempts. 8 attempts with exponential backoff (under 4 s of waiting in the worst case).
export const CATALOG_WRITE_ATTEMPTS = 8;

/** Jittered exponential backoff before attempt `attempt + 1`, capped at 640 ms. */
export function catalogBackoffMs(attempt: number): number {
  const base = Math.min(20 * 2 ** (attempt - 1), 640);
  return base + Math.floor(Math.random() * base);
}

const log = new Logger('CatalogWrite');

/** Short, secret-free description of a database error (code, kind, target). */
export function describeDbError(error: unknown): string {
  const parts: string[] = [];
  let e: unknown = error;
  for (let depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
    const o = e as Record<string, unknown>;
    const bit = [
      o.name,
      o.code,
      o.kind,
      o.originalCode,
      o.meta && JSON.stringify(o.meta),
    ]
      .filter((x) => x !== undefined && x !== null && x !== '')
      .map(String)
      .join(' ');
    if (bit) parts.push(bit);
    e = o.cause;
  }
  return parts.join(' <- ') || String(error);
}

/**
 * R-31: a sequential scan under SERIALIZABLE takes a predicate lock on the whole
 * relation, so on small tables (CI, a fresh tenant) writes of unrelated tenants
 * abort each other and exhaust the retries. Postgres advises encouraging index
 * scans ("A sequential scan will always necessitate a relation-level predicate
 * lock"). SET LOCAL lasts only for this transaction; isolation is unchanged.
 */
export async function preferIndexScans(tx: PrismaTx): Promise<void> {
  await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
}

export async function catalogWrite<T>(
  prisma: TenantPrismaClient,
  fn: (tx: PrismaTx) => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  // A serialization failure rolled the whole transaction back, so running it again is
  // safe; only after the last attempt does the client see 409 CONCURRENT_UPDATE (R-26).
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          await preferIndexScans(tx);
          return fn(tx);
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      const conflict = isWriteConflict(error);
      // Only a conflict that survived every retry is worth a log line.
      if (conflict && attempt === CATALOG_WRITE_ATTEMPTS) {
        log.warn(
          `attempt ${attempt}/${CATALOG_WRITE_ATTEMPTS} failed (writeConflict=${conflict}): ${describeDbError(error)}`,
        );
      }
      if (conflict && attempt < CATALOG_WRITE_ATTEMPTS) {
        // Jittered backoff: concurrent writers that collided should not collide again.
        await sleep(catalogBackoffMs(attempt));
        continue;
      }
      mapCatalogError(error);
    }
  }
}

/**
 * Categories and brands are shared by every company, so only a tenant role
 * that writes products in every company (Owner, Admin) changes them. Read from
 * the database, not from the JWT `perms`.
 */
export async function assertTenantCatalogWriter(
  access: AccessService,
  user: AuthUser,
): Promise<void> {
  if ((await access.companyScope(user, 'products:write')) !== null) {
    throw new ForbiddenException('Yetki yok');
  }
}
