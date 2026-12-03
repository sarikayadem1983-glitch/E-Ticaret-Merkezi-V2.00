import { ForbiddenException, Injectable } from '@nestjs/common';
import type { PrismaTx } from '../database/prisma.types.js';
import { type PlanLimits, planFor } from '../plans/plans.catalog.js';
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
 * SUB-04: refuses an addition that would exceed the tenant's plan. The caller
 * owns the table and passes its current count (read in the same transaction);
 * this module reads only the plan, so it depends on no feature module.
 * Not race-proof: two concurrent additions may both pass (soft limit).
 */
@Injectable()
export class PlanLimitsService {
  constructor(private readonly tenants: TenantsService) {}

  async assertCanAdd(
    tx: PrismaTx,
    resource: LimitedResource,
    current: number,
    adding = 1,
  ): Promise<void> {
    const tenantId = TenantContext.requireTenantId();
    const plan = planFor(await this.tenants.plan(tx, tenantId));
    const limit = plan.limits[resource];
    if (limit === null || current + adding <= limit) return;
    throw new ForbiddenException({
      code: 'PLAN_LIMIT_REACHED',
      message: `${plan.name} paketinin ${LABEL[resource]} limiti dolu (${current}/${limit}). Paketi yükseltmek için bizimle iletişime geçin.`,
      details: [{ resource, limit, current, adding }],
    });
  }
}
