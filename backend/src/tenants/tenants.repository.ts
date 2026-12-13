import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '../database/prisma.types.js';

export interface ProductState {
  pazarvisionEnabled: boolean;
  faturakesPlan: string | null;
}
@Injectable()
export class TenantsRepository {
  create(tx: PrismaTx, data: { name: string; slug: string }) {
    return tx.tenant.create({ data, select: { id: true } });
  }

  /** Every tenant row, deleted ones too: the slug stays unique in the table. */
  findSlugs(tx: PrismaTx, slugs: string[]) {
    return tx.tenant.findMany({
      where: { slug: { in: slugs } },
      select: { slug: true },
    });
  }

  findActive(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, isActive: true, deletedAt: null },
      select: { id: true },
    });
  }

  findPlan(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: { plan: true },
    });
  }

  /** Changes the plan only if it is still `from` (concurrent changes do not both win). */
  setPlan(tx: PrismaTx, id: string, from: string, plan: string) {
    return tx.tenant.updateMany({ where: { id, plan: from }, data: { plan } });
  }

  findProducts(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: { pazarvisionEnabled: true, faturakesPlan: true },
    });
  }

  /** OPS-04: the stored products together with the portal rows that override them. */
  findAccess(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: {
        pazarvisionEnabled: true,
        faturakesPlan: true,
        modules: { select: { module: true, status: true, periodEnd: true } },
      },
    });
  }

  findModule(tx: PrismaTx, tenantId: string, module: string) {
    return tx.tenantModule.findFirst({
      where: { tenantId, module },
      select: { status: true },
    });
  }

  saveModule(
    tx: PrismaTx,
    tenantId: string,
    module: string,
    data: { status: string; reason: string; periodEnd: Date | null },
  ) {
    return tx.tenantModule.upsert({
      where: { tenantId_module: { tenantId, module } },
      create: { tenantId, module, ...data },
      update: data,
    });
  }

  /**
   * Changes FaturaKes plan only if both products are still `from`, so two
   * concurrent changes cannot both pass the "one product stays on" check.
   */
  setFaturakesPlan(
    tx: PrismaTx,
    id: string,
    from: ProductState,
    plan: string | null,
  ) {
    return tx.tenant.updateMany({
      where: { id, ...from },
      data: { faturakesPlan: plan },
    });
  }

  /** Changes PazarVision access only if both products are still `from`. */
  setPazarvisionEnabled(
    tx: PrismaTx,
    id: string,
    from: ProductState,
    enabled: boolean,
  ) {
    return tx.tenant.updateMany({
      where: { id, ...from },
      data: { pazarvisionEnabled: enabled },
    });
  }

  /** FKC-05: everything a limit check needs, in one read. */
  findLimitInputs(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: {
        plan: true,
        pazarvisionEnabled: true,
        faturakesPlan: true,
        modules: { select: { module: true, status: true, periodEnd: true } },
      },
    });
  }

  /**
   * FKC-05: a real write on the tenant row. Its row lock is held until the
   * transaction ends, so a concurrent limit check in another transaction waits
   * here and then counts the committed rows (proved by plan-limits e2e).
   */
  lockForLimits(tx: PrismaTx, id: string) {
    return tx.tenant.updateMany({
      where: { id },
      data: { limitsLock: { increment: 1 } },
    });
  }

  findProfile(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true, slug: true },
    });
  }
}
