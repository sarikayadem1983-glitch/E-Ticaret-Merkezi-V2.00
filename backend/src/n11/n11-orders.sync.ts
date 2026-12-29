import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { N11Adapter, type N11Order } from '../channels/n11.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const N11_ORDERS_PULL = 'n11.orders.pull';
export const MAX_DAYS = 14;
const PAGE = 50;
const MAX_PAGES = 1000;
const DAY_MS = 86_400_000;

export interface OrdersPullPayload {
  days: number;
}

export function parseOrdersPayload(raw: unknown): OrdersPullPayload {
  const r = raw as { days?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).length !== 1 ||
    typeof r.days !== 'number' ||
    !Number.isInteger(r.days) ||
    r.days < 1 ||
    r.days > MAX_DAYS
  )
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  return { days: r.days };
}

const STATUS: Readonly<Record<string, OrderStatus>> = {
  created: 'created',
  new: 'created',
  approved: 'created',
  picking: 'picking',
  shipped: 'shipped',
  delivered: 'delivered',
  undelivered: 'undelivered',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  // n11 keeps a split package in the list as Unpacked; mapping it to cancelled
  // avoids double-reserving stock alongside the replacement packages.
  unpacked: 'cancelled',
  unsupplied: 'unsupplied',
  returned: 'returned',
};

const normalizeStatus = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '');

/**
 * Local status of an order from its line statuses. Lines that disagree or a
 * status we do not know give null: the order is skipped (counted) instead of
 * being filed under a wrong status.
 */
export function orderStatus(order: N11Order): OrderStatus | null {
  const pkgStatus = normalizeStatus(order.status);
  if (pkgStatus !== '') {
    return STATUS[pkgStatus] ?? null;
  }
  const found = new Set(
    order.lines.map((l) => STATUS[normalizeStatus(l.status)]),
  );
  if (found.size !== 1) return null;
  return [...found][0] ?? null;
}

const cents = (s: string) => Math.round(Number(s) * 100);
const fixed = (c: number) => (c / 100).toFixed(2);

export function orderHash(order: N11Order, status: OrderStatus): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        status,
        order.lines.map((l) => [l.externalLineId, l.quantity, l.lineTotal]),
        order.cargo
          ? [
              order.cargo.provider,
              order.cargo.trackingNumber,
              order.cargo.trackingUrl,
            ]
          : null,
      ]),
    )
    .digest('hex');
}

/**
 * INT-N11-03a: reads n11 orders (read-only towards n11) and
 * imports them as local orders, one per shipment package (`orderNumber/packageId`). Re-runs are idempotent
 * (external refs); a newer status moves the order through the ORD-02 table.
 * Lines link to local variants through the n11 SKUs stored by INT-HB-01;
 * unlinked lines are counted (`linesUnmatched`). No customer data is imported.
 * Cargo, cancel and return WRITES to n11 are not part of this job.
 */
@Injectable()
export class N11OrdersSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly orders: OrdersService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: N11Adapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<OrdersPullPayload>(
      N11_ORDERS_PULL,
      (payload, ctx) => this.run(ctx, payload.days),
      { parse: parseOrdersPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(ctx: SyncContext, days: number, now = new Date()): Promise<void> {
    if (ctx.channel !== 'n11')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    const from = new Date(now.getTime() - days * DAY_MS);
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const res = await this.adapter.listPackages(ctx.credentials, {
        from,
        to: now,
        page,
        size: PAGE,
      });
      if (!res.count) return;
      ctx.stats.skipped += res.count - res.orders.length;
      const skus = [
        ...new Set(res.orders.flatMap((o) => o.lines.map((l) => l.n11Id))),
      ];
      const variantIds = await this.refs.localIdsByExternal(
        ctx.channelAccountId,
        'variant',
        skus,
      );
      for (const order of res.orders) {
        if (seen.has(order.packageId)) continue;
        seen.add(order.packageId);
        await this.apply(order, ctx, variantIds);
      }
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }

  private async apply(
    order: N11Order,
    ctx: SyncContext,
    variantIds: Map<string, string>,
  ): Promise<void> {
    const status = orderStatus(order);
    if (status === null) {
      ctx.stats.skipped += 1;
      ctx.stats.statusUnknown = (ctx.stats.statusUnknown ?? 0) + 1;
      return;
    }
    const subtotal = order.lines.reduce(
      (n, l) => n + cents(l.lineTotal) + cents(l.discount),
      0,
    );
    const discountTotal = order.lines.reduce((n, l) => n + cents(l.discount), 0);
    const channelDiscountTotal = order.lines.reduce(
      (n, l) => n + cents(l.channelDiscount),
      0,
    );
    const total = order.lines.reduce((n, l) => n + cents(l.lineTotal), 0);
    const cargo = order.cargo?.trackingNumber
      ? {
          provider: order.cargo.provider,
          trackingNo: order.cargo.trackingNumber,
          trackingUrl: order.cargo.trackingUrl,
        }
      : null;
    const r = await this.orders.applyChannelPackage(
      {
        companyId: ctx.companyId,
        channel: 'n11',
        channelAccountId: ctx.channelAccountId,
        externalOrderNo: `${order.orderNumber}/${order.packageId}`,
        status,
        currency: order.currency,
        subtotal: fixed(subtotal),
        discountTotal: fixed(discountTotal),
        channelDiscountTotal: fixed(channelDiscountTotal),
        total: fixed(total),
        orderedAt: order.orderedAt,
        cargo,
        lines: order.lines.map((l) => ({
          externalLineId: l.externalLineId,
          barcode: l.n11Id,
          productBarcode: l.productBarcode,
          sku: l.stockCode,
          name: l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discount: l.discount,
          vatRate: l.vatRate,
          lineTotal: l.lineTotal,
        })),
      },
      {
        claim: (tx) =>
          ctx.claim(
            {
              entityType: 'order',
              externalId: order.packageId,
              externalUpdatedAt: null,
              payloadHash: orderHash(order, status),
            },
            tx,
          ),
        link: (refId, localId, tx) => ctx.linkLocal(refId, localId, tx),
        variantIdsByBarcode: variantIds,
        syncJobId: ctx.syncJobId,
        onLinesLinked: (n) => {
          ctx.stats.linesLinked = (ctx.stats.linesLinked ?? 0) + n;
        },
      },
    );
    const s = ctx.stats;
    if (r === 'status_changed') s.statusChanged = (s.statusChanged ?? 0) + 1;
    else if (r === 'status_refused') {
      s.processed -= 1;
      s.updated -= 1;
      s.statusRefused = (s.statusRefused ?? 0) + 1;
    } else if (r === 'created_unreserved')
      s.unreserved = (s.unreserved ?? 0) + 1;
    if (r === 'created' || r === 'created_unreserved')
      s.linesUnmatched =
        (s.linesUnmatched ?? 0) +
        order.lines.filter((l) => !variantIds.has(l.n11Id)).length;
  }
}
