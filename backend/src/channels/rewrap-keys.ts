import type { INestApplicationContext } from '@nestjs/common';
import { ChannelsService } from './channels.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { PRISMA, type TenantPrismaClient } from '../database/prisma.service.js';
import { EInvoiceService } from '../e-invoice/e-invoice.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';

export interface RewrapReport {
  tenants: number;
  rewrapped: number;
  failed: number;
  /** Counted after the pass: rows still under another key. */
  remaining: number;
}

/**
 * R-30: re-wraps every record encrypted with the channel KEKs (channel accounts,
 * e-invoice accounts, customer data) under the active key, one tenant at a time.
 * Only tenant ids are read across tenants. Returns counts, never values.
 */
export async function rewrapAllTenants(
  app: INestApplicationContext,
): Promise<RewrapReport> {
  const prisma = app.get<TenantPrismaClient>(PRISMA);
  const stores = app.get(TenantsService);
  const services = [
    app.get(ChannelsService),
    app.get(EInvoiceService),
    app.get(CustomersService),
  ];
  // Suspended and deleted stores too: their rows still hold the old key.
  const tenants = await TenantContext.runAsSystem(() => stores.allIds(prisma));
  const report: RewrapReport = {
    tenants: tenants.length,
    rewrapped: 0,
    failed: 0,
    remaining: 0,
  };
  for (const { id } of tenants) {
    for (const service of services) {
      try {
        const r = await TenantContext.run(id, () => service.rewrapAll());
        report.rewrapped += r.rewrapped;
        report.failed += r.failed;
      } catch {
        report.failed++;
      }
    }
  }
  // Verified, not inferred: a row skipped by a concurrent edit is still counted here.
  for (const { id } of tenants) {
    for (const service of services) {
      report.remaining += await TenantContext.run(
        id,
        async () => await service.pendingRewrap(),
      );
    }
  }
  return report;
}
