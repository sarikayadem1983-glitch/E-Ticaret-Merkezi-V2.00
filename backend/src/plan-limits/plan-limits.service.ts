import { ForbiddenException, Injectable } from '@nestjs/common';
import type { PrismaTx } from '../database/prisma.types.js';
import { type PlanLimits, planFor } from '../plans/plans.catalog.js';
import {
  faturakesPlanFor,
  monthlyInvoiceQuota,
  seatLimits,
  type TenantProducts,
} from '../plans/products.catalog.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';

export type LimitedResource = keyof PlanLimits;

const LABEL: Record<LimitedResource, string> = {
  companies: 'firma',
  channelAccounts: 'pazaryeri hesabı',
  products: 'ürün',
  users: 'kullanıcı',
};

/**
 * FKC-05: these limits are race-proof. The tenant row is locked before the
 * count, so two concurrent additions cannot both take the last slot. The other
 * resources stay soft limits (SUB-04).
 */
const SERIALISED: ReadonlySet<LimitedResource> = new Set(['companies', 'users']);

export function limitReached(
  planName: string,
  what: string,
  details: Record<string, unknown> & { limit: number; current: number },
) {
  return new ForbiddenException({
    code: 'PLAN_LIMIT_REACHED',
    message: `${planName} paketinin ${what} limiti dolu (${details.current}/${details.limit}). Paketi yükseltmek için bizimle iletişime geçin.`,
    details: [details],
  });
}

/**
 * SUB-04 / FKC-05: refuses an addition that would exceed the tenant's plan.
 * The caller owns the table and passes a counter that reads the current count
 * in the same transaction; it runs after the lock. This module reads only the
 * tenant's plan and products, so it depends on no feature module.
 */
@Injectable()
export class PlanLimitsService {
  constructor(private readonly tenants: TenantsService) {}

  private async inputs(tx: PrismaTx, tenantId: string) {
    const t = await this.tenants.limitInputs(tx, tenantId);
    const products: TenantProducts = {
      pazarvisionEnabled: t?.pazarvisionEnabled ?? true,
      faturakesPlan: t?.faturakesPlan ?? null,
    };
    return { plan: planFor(t?.plan), products };
  }

  async assertCanAdd(
    tx: PrismaTx,
    resource: LimitedResource,
    count: () => Promise<number>,
    adding = 1,
  ): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    if (SERIALISED.has(resource)) await this.tenants.lockForLimits(tx, tenantId);
    const { plan, products } = await this.inputs(tx, tenantId);
    let limit: number | null = plan.limits[resource];
    let planName = plan.name;
    if (resource === 'companies' || resource === 'users') {
      limit = seatLimits(products, plan.limits)[resource];
      const fk = faturakesPlanFor(products.faturakesPlan);
      if (fk && !products.pazarvisionEnabled) planName = fk.name;
    }
    if (limit === null) return;
    const current = await count();
    if (current + adding <= limit) return;
    throw limitReached(planName, LABEL[resource], { resource, limit, current, adding });
  }

  /**
   * FKC-05: the tenant's monthly live invoice quota. Only the FaturaKes package
   * sets one; limit null = no quota.
   */
  async invoiceQuota(
    tx: PrismaTx,
  ): Promise<{ limit: number | null; planName: string | null }> {
    const { products } = await this.inputs(tx, TenantContext.requireTenantId());
    return {
      limit: monthlyInvoiceQuota(products),
      planName: faturakesPlanFor(products.faturakesPlan)?.name ?? null,
    };
  }
}
