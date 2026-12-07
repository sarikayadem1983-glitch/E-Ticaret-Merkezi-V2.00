import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '../database/prisma.types.js';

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

  /** Changes FaturaKes plan only if it is still `from` (null = not subscribed). */
  setFaturakesPlan(
    tx: PrismaTx,
    id: string,
    from: string | null,
    plan: string | null,
  ) {
    return tx.tenant.updateMany({
      where: { id, faturakesPlan: from },
      data: { faturakesPlan: plan },
    });
  }

  /** Changes PazarVision access only if it is still `from`. */
  setPazarvisionEnabled(
    tx: PrismaTx,
    id: string,
    from: boolean,
    enabled: boolean,
  ) {
    return tx.tenant.updateMany({
      where: { id, pazarvisionEnabled: from },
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
