import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import type { AuthUser } from '../auth/decorators.js';
import { money } from '../catalog/pricing.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import type {
  ChannelBuyboxStatus,
  ListChannelBuyboxQuery,
} from './channel-buybox.dto.js';

export const READ = 'products:read';

export interface ChannelBuyboxOwner {
  companyId: string;
  channelAccountId: string;
  channel: string;
}

export interface ChannelBuyboxUpsertInput {
  variantId: string;
  barcode: string;
  buyboxOrder: number | null;
  buyboxPrice: string | null;
  secondPrice: string | null;
  thirdPrice: string | null;
  hasMultipleSeller: boolean | null;
  checkedAt: Date;
}

export interface UpsertManyResult {
  created: number;
  updated: number;
  unchanged: number;
}

const BUYBOX_FIELDS = {
  id: true,
  channel: true,
  companyId: true,
  variantId: true,
  barcode: true,
  buyboxOrder: true,
  buyboxPrice: true,
  secondPrice: true,
  thirdPrice: true,
  hasMultipleSeller: true,
  checkedAt: true,
} satisfies Prisma.ChannelBuyboxSelect;

type BuyboxRow = Prisma.ChannelBuyboxGetPayload<{
  select: typeof BUYBOX_FIELDS;
}>;

const EXISTING_FIELDS = {
  id: true,
  variantId: true,
  barcode: true,
  buyboxOrder: true,
  buyboxPrice: true,
  secondPrice: true,
  thirdPrice: true,
  hasMultipleSeller: true,
  checkedAt: true,
} satisfies Prisma.ChannelBuyboxSelect;

type ExistingRow = Prisma.ChannelBuyboxGetPayload<{
  select: typeof EXISTING_FIELDS;
}>;

const decimalStr = (value: Prisma.Decimal | null): string | null =>
  value === null ? null : money(value);

export const buyboxStatus = (order: number | null): ChannelBuyboxStatus =>
  order === null ? 'UNKNOWN' : order === 1 ? 'WON' : 'LOST';

const sameBuyboxValues = (
  row: ExistingRow,
  item: ChannelBuyboxUpsertInput,
): boolean =>
  row.barcode === item.barcode &&
  row.buyboxOrder === item.buyboxOrder &&
  decimalStr(row.buyboxPrice) === item.buyboxPrice &&
  decimalStr(row.secondPrice) === item.secondPrice &&
  decimalStr(row.thirdPrice) === item.thirdPrice &&
  row.hasMultipleSeller === item.hasMultipleSeller;

/**
 * Sole owner of `channel_buybox`. Marketplace sync handlers write through
 * `upsertMany`; UI reads go through `list`, scoped by `companyScope`.
 * Product labels and channel prices are read via `ProductsService`.
 */
@Injectable()
export class ChannelBuyboxService {
  constructor(
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
    private readonly access: AccessService,
    private readonly products: ProductsService,
  ) {}

  /**
   * Idempotent batch upsert keyed by `(tenant_id, channel_account_id, variant_id)`.
   * When Buybox fields are unchanged only `checkedAt` advances (counted as unchanged).
   */
  async upsertMany(
    owner: ChannelBuyboxOwner,
    items: readonly ChannelBuyboxUpsertInput[],
  ): Promise<UpsertManyResult> {
    if (items.length === 0) return { created: 0, updated: 0, unchanged: 0 };
    const byVariant = new Map<string, ChannelBuyboxUpsertInput>();
    for (const item of items) byVariant.set(item.variantId, item);
    const unique = [...byVariant.values()];
    const tenantId = TenantContext.requireTenantId();

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.channelBuybox.findMany({
        where: {
          channelAccountId: owner.channelAccountId,
          variantId: { in: unique.map((i) => i.variantId) },
        },
        select: EXISTING_FIELDS,
      });
      const existingByVariant = new Map(existing.map((r) => [r.variantId, r]));

      let created = 0;
      let updated = 0;
      let unchanged = 0;

      for (const item of unique) {
        const current = existingByVariant.get(item.variantId);
        if (current) {
          if (sameBuyboxValues(current, item)) {
            if (current.checkedAt.getTime() !== item.checkedAt.getTime()) {
              await tx.channelBuybox.update({
                where: { id: current.id },
                data: { checkedAt: item.checkedAt },
              });
            }
            unchanged += 1;
            continue;
          }
          await tx.channelBuybox.update({
            where: { id: current.id },
            data: {
              barcode: item.barcode,
              buyboxOrder: item.buyboxOrder,
              buyboxPrice: item.buyboxPrice,
              secondPrice: item.secondPrice,
              thirdPrice: item.thirdPrice,
              hasMultipleSeller: item.hasMultipleSeller,
              checkedAt: item.checkedAt,
            },
          });
          updated += 1;
        } else {
          await tx.channelBuybox.upsert({
            where: {
              tenantId_channelAccountId_variantId: {
                tenantId,
                channelAccountId: owner.channelAccountId,
                variantId: item.variantId,
              },
            },
            create: {
              tenantId,
              companyId: owner.companyId,
              channelAccountId: owner.channelAccountId,
              channel: owner.channel,
              variantId: item.variantId,
              barcode: item.barcode,
              buyboxOrder: item.buyboxOrder,
              buyboxPrice: item.buyboxPrice,
              secondPrice: item.secondPrice,
              thirdPrice: item.thirdPrice,
              hasMultipleSeller: item.hasMultipleSeller,
              checkedAt: item.checkedAt,
            },
            update: {
              barcode: item.barcode,
              buyboxOrder: item.buyboxOrder,
              buyboxPrice: item.buyboxPrice,
              secondPrice: item.secondPrice,
              thirdPrice: item.thirdPrice,
              hasMultipleSeller: item.hasMultipleSeller,
              checkedAt: item.checkedAt,
            },
          });
          created += 1;
        }
      }

      return { created, updated, unchanged };
    });
  }

  /**
   * Lists Buybox rows within the member's authorized companies (`products:read`).
   * Only active, non-deleted channel accounts and non-deleted variants/products
   * are listed or counted. Counts (`won`, `lost`, `unknown`) and `lastCheckedAt`
   * are independent of the status filter and pagination. Rows are ordered
   * LOST, UNKNOWN, WON, then `checkedAt` desc, `id` asc.
   */
  async list(user: AuthUser, q: ListChannelBuyboxQuery) {
    const page = q.page ?? 1;
    const perPage = q.per_page ?? 20;
    const scope = await this.access.companyScope(user, READ);
    let companyIds: string[] | undefined;
    if (scope === null) {
      companyIds = q.company_id ? [q.company_id] : undefined;
    } else {
      companyIds = q.company_id
        ? scope.filter((id) => id === q.company_id)
        : scope;
    }
    if (companyIds && companyIds.length === 0) {
      return {
        data: [],
        meta: {
          page,
          per_page: perPage,
          total: 0,
          won: 0,
          lost: 0,
          unknown: 0,
          lastCheckedAt: null,
        },
      };
    }

    const baseWhere: Prisma.ChannelBuyboxWhereInput = {
      ...(companyIds ? { companyId: { in: companyIds } } : {}),
      channelAccount: { deletedAt: null, isActive: true },
      variant: { deletedAt: null, product: { deletedAt: null } },
    };

    // One RepeatableRead snapshot: a concurrent pull must not mix old rows with new counts.
    const { rows, total, won, lost, unknown, lastCheckedAt } =
      await this.prisma.$transaction(
        async (tx) => {
          const lostCount = await tx.channelBuybox.count({
            where: { ...baseWhere, buyboxOrder: { gt: 1 } },
          });
          const unknownCount = await tx.channelBuybox.count({
            where: { ...baseWhere, buyboxOrder: null },
          });
          const wonCount = await tx.channelBuybox.count({
            where: { ...baseWhere, buyboxOrder: 1 },
          });
          const agg = await tx.channelBuybox.aggregate({
            where: baseWhere,
            _max: { checkedAt: true },
          });

          const buckets: {
            count: number;
            filter: Prisma.ChannelBuyboxWhereInput;
          }[] =
            q.status === 'LOST'
              ? [{ count: lostCount, filter: { buyboxOrder: { gt: 1 } } }]
              : q.status === 'UNKNOWN'
                ? [{ count: unknownCount, filter: { buyboxOrder: null } }]
                : q.status === 'WON'
                  ? [{ count: wonCount, filter: { buyboxOrder: 1 } }]
                  : [
                      {
                        count: lostCount,
                        filter: { buyboxOrder: { gt: 1 } },
                      },
                      {
                        count: unknownCount,
                        filter: { buyboxOrder: null },
                      },
                      { count: wonCount, filter: { buyboxOrder: 1 } },
                    ];

          const filteredTotal = buckets.reduce((sum, b) => sum + b.count, 0);
          const collected: BuyboxRow[] = [];
          let skip = (page - 1) * perPage;
          let take = perPage;

          for (const bucket of buckets) {
            if (take <= 0) break;
            if (skip >= bucket.count) {
              skip -= bucket.count;
              continue;
            }
            const chunk = Math.min(take, bucket.count - skip);
            const part = await tx.channelBuybox.findMany({
              where: { ...baseWhere, ...bucket.filter },
              select: BUYBOX_FIELDS,
              orderBy: [{ checkedAt: 'desc' }, { id: 'asc' }],
              skip,
              take: chunk,
            });
            collected.push(...part);
            skip = 0;
            take -= part.length;
          }

          return {
            rows: collected,
            total: filteredTotal,
            won: wonCount,
            lost: lostCount,
            unknown: unknownCount,
            lastCheckedAt: agg._max.checkedAt
              ? agg._max.checkedAt.toISOString()
              : null,
          };
        },
        { isolationLevel: 'RepeatableRead' },
      );

    const variantIds = [...new Set(rows.map((r) => r.variantId))];
    const labels = await this.products.variantLabels(variantIds);

    const byCompanyChannel = new Map<
      string,
      { companyId: string; channel: string; ids: Set<string> }
    >();
    for (const r of rows) {
      const key = `${r.companyId}:${r.channel}`;
      let group = byCompanyChannel.get(key);
      if (!group) {
        group = { companyId: r.companyId, channel: r.channel, ids: new Set() };
        byCompanyChannel.set(key, group);
      }
      group.ids.add(r.variantId);
    }

    const priceByKey = new Map<string, string>();
    for (const { companyId, channel, ids } of byCompanyChannel.values()) {
      const prices = await this.products.channelPrices(
        companyId,
        [...ids],
        channel,
      );
      for (const [variantId, amount] of prices) {
        priceByKey.set(`${companyId}:${channel}:${variantId}`, amount);
      }
    }

    return {
      data: rows.map((row) => {
        const label = labels.get(row.variantId);
        return {
          id: row.id,
          channel: row.channel,
          companyId: row.companyId,
          variantId: row.variantId,
          sku: label?.sku ?? '',
          productName: label?.name ?? '',
          barcode: row.barcode,
          status: buyboxStatus(row.buyboxOrder),
          order: row.buyboxOrder,
          buyboxPrice: decimalStr(row.buyboxPrice),
          secondPrice: decimalStr(row.secondPrice),
          thirdPrice: decimalStr(row.thirdPrice),
          hasMultipleSeller: row.hasMultipleSeller,
          ourPrice:
            priceByKey.get(`${row.companyId}:${row.channel}:${row.variantId}`) ??
            null,
          checkedAt: row.checkedAt.toISOString(),
        };
      }),
      meta: {
        page,
        per_page: perPage,
        total,
        won,
        lost,
        unknown,
        lastCheckedAt,
      },
    };
  }
}
