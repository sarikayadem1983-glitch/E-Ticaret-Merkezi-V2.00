import { Injectable } from '@nestjs/common';
import { maskEmail } from '../common/mask-email.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { PrismaTx } from '../database/prisma.types.js';
import { setTransactionReadOnly } from '../database/read-only-transaction.js';

export const SUPPORT_VIEWS = [
  'overview',
  'companies',
  'users',
  'products',
  'orders',
  'sync-jobs',
  'channels',
  'audit',
] as const;
export type SupportView = (typeof SUPPORT_VIEWS)[number];

export const SUPPORT_PAGE_SIZE = 50;

/**
 * OPS-04: everything support may see of a store, and nothing else. A reporting
 * read across modules, so every field is named: never a credential, a customer,
 * an address, a password or 2FA field, a token or a file. Run only inside the
 * store's own tenant context and inside `readOnly`.
 */
@Injectable()
export class SupportViewsRepository {
  constructor(@InjectPrisma() private readonly prisma: TenantPrismaClient) {}

  /** `work` in a transaction in which the database refuses every write. */
  readOnly<T>(work: (tx: PrismaTx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await setTransactionReadOnly(tx);
        return work(tx);
      },
      { timeout: 20_000 },
    );
  }

  read(tx: PrismaTx, view: SupportView, tenantId: string, page: number) {
    const slice = {
      skip: (page - 1) * SUPPORT_PAGE_SIZE,
      take: SUPPORT_PAGE_SIZE,
    };
    switch (view) {
      case 'overview':
        return this.overview(tx, tenantId);
      case 'companies':
        return tx.company.findMany({
          select: {
            id: true,
            legalName: true,
            city: true,
            isActive: true,
            eInvoiceEnabled: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          ...slice,
        });
      case 'users':
        return this.users(tx, slice);
      case 'products':
        return this.products(tx, slice);
      case 'orders':
        // No customer and no tracking number: both lead to the buyer.
        return tx.order.findMany({
          select: {
            id: true,
            channel: true,
            externalOrderNo: true,
            status: true,
            currency: true,
            total: true,
            cargoProvider: true,
            orderedAt: true,
          },
          orderBy: [{ orderedAt: 'desc' }, { id: 'desc' }],
          ...slice,
        });
      case 'sync-jobs':
        // No payload and no stats: they can carry product or buyer data.
        return tx.syncJob.findMany({
          select: {
            id: true,
            kind: true,
            status: true,
            errorCode: true,
            attempts: true,
            queuedAt: true,
            finishedAt: true,
          },
          orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }],
          ...slice,
        });
      case 'channels':
        return tx.channelAccount.findMany({
          where: { deletedAt: null },
          select: {
            id: true,
            channel: true,
            name: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          ...slice,
        });
      case 'audit':
        // What happened and when; never the before/after values.
        return tx.auditLog.findMany({
          select: {
            id: true,
            action: true,
            module: true,
            entityType: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...slice,
        });
    }
  }

  private async overview(tx: PrismaTx, tenantId: string) {
    const store = await tx.tenant.findFirst({
      where: { id: tenantId },
      select: { name: true, slug: true, plan: true, createdAt: true },
    });
    return {
      ...store,
      companies: await tx.company.count({ where: { isActive: true } }),
      users: await tx.tenantMembership.count({ where: { status: 'active' } }),
      products: await tx.product.count({ where: { deletedAt: null } }),
      orders: await tx.order.count(),
      channelAccounts: await tx.channelAccount.count({
        where: { deletedAt: null },
      }),
      failedSyncJobs: await tx.syncJob.count({ where: { status: 'failed' } }),
    };
  }

  private async users(tx: PrismaTx, slice: { skip: number; take: number }) {
    const rows = await tx.tenantMembership.findMany({
      select: {
        userId: true,
        status: true,
        joinedAt: true,
        user: { select: { email: true } },
        userRoles: { select: { role: { select: { name: true } } } },
      },
      orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
      ...slice,
    });
    return rows.map((r) => ({
      id: r.userId,
      email: maskEmail(r.user.email),
      roles: r.userRoles.map((u) => u.role.name),
      status: r.status,
      joinedAt: r.joinedAt,
    }));
  }

  private async products(tx: PrismaTx, slice: { skip: number; take: number }) {
    const products = await tx.product.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        variants: {
          where: { deletedAt: null },
          select: { id: true, sku: true, barcode: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...slice,
    });
    const levels = await tx.stockLevel.groupBy({
      by: ['variantId'],
      where: {
        variantId: {
          in: products.flatMap((p) => p.variants.map((v) => v.id)),
        },
      },
      _sum: { onHand: true, reserved: true },
    });
    const stock = new Map(levels.map((l) => [l.variantId, l._sum]));
    return products.map((p) => ({
      ...p,
      variants: p.variants.map((v) => ({
        ...v,
        onHand: stock.get(v.id)?.onHand ?? 0,
        reserved: stock.get(v.id)?.reserved ?? 0,
      })),
    }));
  }
}
