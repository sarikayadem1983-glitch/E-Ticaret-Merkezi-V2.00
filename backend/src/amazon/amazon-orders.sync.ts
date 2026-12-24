import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  AmazonAdapter,
  type AmazonOrder,
  type AmazonOrderLine,
} from '../channels/amazon.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const AMAZON_ORDERS_PULL = 'amazon.orders.pull';
export const MAX_DAYS = 14;
const MAX_PAGES = 200;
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

/** Amazon OrderStatus → local status. Anything else (e.g. Pending, no prices yet) is skipped. */
const STATUS: Readonly<Record<string, OrderStatus>> = {
  Unshipped: 'created',
  PartiallyShipped: 'picking',
  Shipped: 'shipped',
  Canceled: 'cancelled',
  Unfulfillable: 'unsupplied',
};

export const orderStatus = (status: string): OrderStatus | null =>
  STATUS[status] ?? null;

const cents = (s: string) => Math.round(Number(s) * 100);
const fixed = (c: number) => (c / 100).toFixed(2);

export function orderHash(
  status: OrderStatus,
  lines: readonly AmazonOrderLine[],
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        status,
        lines.map((l) => [l.externalLineId, l.quantity, l.lineTotal]),
      ]),
    )
    .digest('hex');
}

/**
 * INT-AMZ-03a: reads Amazon orders (read-only) and imports them as local
 * orders, one per AmazonOrderId. No buyer, address or other restricted PII is
 * requested or stored (no Restricted Data Token); the imported order carries
 * no customer. Lines link to local variants through the seller SKUs stored by
 * INT-AMZ-01. Pending orders (no prices yet), unknown statuses and unusable
 * lines are skipped and counted. Shipment confirmation and returns (writes to
 * Amazon) are not part of this job.
 */
@Injectable()
export class AmazonOrdersSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly orders: OrdersService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: AmazonAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<OrdersPullPayload>(
      AMAZON_ORDERS_PULL,
      (payload, ctx) => this.run(ctx, payload.days),
      { parse: parseOrdersPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(ctx: SyncContext, days: number, now = new Date()): Promise<void> {
    if (ctx.channel !== 'amazon')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    const createdAfter = new Date(now.getTime() - days * DAY_MS);
    let token: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const res = await this.adapter.listOrders(ctx.credentials, {
        createdAfter,
        nextToken: token,
      });
      ctx.stats.skipped += res.count - res.orders.length;
      for (const order of res.orders) {
        if (seen.has(order.amazonOrderId)) continue;
        seen.add(order.amazonOrderId);
        await this.apply(order, ctx);
      }
      if (!res.nextToken) return;
      token = res.nextToken;
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }

  private async apply(order: AmazonOrder, ctx: SyncContext): Promise<void> {
    const status = orderStatus(order.status);
    if (status === null) {
      ctx.stats.skipped += 1;
      ctx.stats.statusUnknown = (ctx.stats.statusUnknown ?? 0) + 1;
      return;
    }
    await ctx.takeRate();
    const lines = await this.adapter.orderItems(
      ctx.credentials,
      order.amazonOrderId,
    );
    if (lines === null) {
      ctx.stats.skipped += 1;
      return;
    }
    const variantIds = await this.refs.localIdsByExternal(
      ctx.channelAccountId,
      'variant',
      [...new Set(lines.map((l) => l.sku))],
    );
    const total = lines.reduce((n, l) => n + cents(l.lineTotal), 0);
    const r = await this.orders.applyChannelPackage(
      {
        companyId: ctx.companyId,
        channel: 'amazon',
        channelAccountId: ctx.channelAccountId,
        externalOrderNo: order.amazonOrderId,
        status,
        currency: order.currency,
        subtotal: fixed(total),
        discountTotal: '0.00',
        channelDiscountTotal: '0.00',
        total: fixed(total),
        orderedAt: order.orderedAt,
        lines: lines.map((l) => ({
          externalLineId: l.externalLineId,
          barcode: l.sku,
          sku: l.sku,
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
              externalId: order.amazonOrderId,
              externalUpdatedAt: null,
              payloadHash: orderHash(status, lines),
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
        lines.filter((l) => !variantIds.has(l.sku)).length;
  }
}
