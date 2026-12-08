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

  findProfile(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true, slug: true },
    });
  }
}
