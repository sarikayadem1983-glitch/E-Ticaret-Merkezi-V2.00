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

  setPlan(tx: PrismaTx, id: string, plan: string) {
    return tx.tenant.update({ where: { id }, data: { plan }, select: { id: true } });
  }

  findProfile(tx: PrismaTx, id: string) {
    return tx.tenant.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true, slug: true },
    });
  }
}
