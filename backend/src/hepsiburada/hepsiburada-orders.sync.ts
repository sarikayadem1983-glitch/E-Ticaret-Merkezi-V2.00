import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  HepsiburadaAdapter,
  type HbOrder,
} from '../channels/hepsiburada.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const HB_ORDERS_PULL = 'hepsiburada.orders.pull';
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
  open: 'created',
  new: 'created',
  created: 'created',
  packaged: 'picking',
  picking: 'picking',
  intransit: 'shipped',
  shipped: 'shipped',
  delivered: 'delivered',
  undelivered: 'undelivered',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  returned: 'returned',
};

/**
 * Local status of an order from its line statuses. Lines that disagree or a
 * status we do not know give null: the order is skipped (counted) instead of
 * being filed under a wrong status.
 */
export function orderStatus(order: HbOrder): OrderStatus | null {
  const found = new Set(
    order.lines.map(
      (l) => STATUS[l.status.toLowerCase().replace(/[\s_-]/g, '')],
    ),
  );
  if (found.size !== 1) return null;
  return [...found][0] ?? null;
}

const cents = (s: string) => Math.round(Number(s) * 100);
const fixed = (c: number) => (c / 100).toFixed(2);

export function orderHash(order: HbOrder, status: OrderStatus): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        status,
        order.lines.map((l) => [l.externalLineId, l.quantity, l.lineTotal]),
      ]),
    )
    .digest('hex');
}

/**
 * INT-HB-03a: reads Hepsiburada orders (read-only towards Hepsiburada) and
 * imports them as local orders, one per order number. Re-runs are idempotent
 * (external refs); a newer status moves the order through the ORD-02 table.
 * Lines link to local variants through the Hepsiburada SKUs stored by INT-HB-01;
 * unlinked lines are counted (`linesUnmatched`). No customer data is imported.
 * Cargo, cancel and return WRITES to Hepsiburada are not part of this job.
 */
@Injectable()
export class HepsiburadaOrdersSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly orders: OrdersService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: HepsiburadaAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<OrdersPullPayload>(
      HB_ORDERS_PULL,
      (payload, ctx) => this.run(ctx, payload.days),
      { parse: parseOrdersPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(ctx: SyncContext, days: number, now = new Date()): Promise<void> {
    if (ctx.channel !== 'hepsiburada')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    const from = new Date(now.getTime() - days * DAY_MS);
    let offset = 0;
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const res = await this.adapter.listOrders(ctx.credentials, {
        from,
        to: now,
        offset,
        limit: PAGE,
      });
      if (!res.count) return;
      offset += res.count;
      ctx.stats.skipped += res.count - res.orders.length;
      const skus = [
        ...new Set(res.orders.flatMap((o) => o.lines.map((l) => l.hbSku))),
      ];
      const variantIds = await this.refs.localIdsByExternal(
        ctx.channelAccountId,
        'variant',
        skus,
      );
      for (const order of res.orders) {
        if (seen.has(order.orderNumber)) continue;
        seen.add(order.orderNumber);
        await this.apply(order, ctx, variantIds);
      }
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }

  private async apply(
    order: HbOrder,
    ctx: SyncContext,
    variantIds: Map<string, string>,
  ): Promise<void> {
    const status = orderStatus(order);
    if (status === null) {
      ctx.stats.skipped += 1;
      ctx.stats.statusUnknown = (ctx.stats.statusUnknown ?? 0) + 1;
      return;
    }
    const total = order.lines.reduce((n, l) => n + cents(l.lineTotal), 0);
    const r = await this.orders.applyChannelPackage(
      {
        companyId: ctx.companyId,
        channel: 'hepsiburada',
        channelAccountId: ctx.channelAccountId,
        externalOrderNo: order.orderNumber,
        status,
        currency: order.currency,
        subtotal: fixed(total),
        discountTotal: '0.00',
        channelDiscountTotal: '0.00',
        total: fixed(total),
        orderedAt: order.orderedAt,
        lines: order.lines.map((l) => ({
          externalLineId: l.externalLineId,
          barcode: l.hbSku,
          sku: l.merchantSku,
          name: l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discount: '0.00',
          vatRate: null,
          lineTotal: l.lineTotal,
        })),
      },
      {
        claim: (tx) =>
          ctx.claim(
            {
              entityType: 'order',
              externalId: order.orderNumber,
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
        order.lines.filter((l) => !variantIds.has(l.hbSku)).length;
  }
}
