import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  HepsiburadaAdapter,
  type HbOrderLine,
  type HbPackage,
} from '../channels/hepsiburada.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const HB_ORDERS_PULL = 'hepsiburada.orders.pull';
export const MAX_DAYS = 14;
const OPEN_LIMIT = 100;
const PACKAGES_LIMIT = 10;
const STAGE_LIMIT = 50;
const CANCELLED_LIMIT = 50;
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

const STAGE_RANK = {
  packaged: 0,
  shipped: 1,
  undelivered: 2,
  delivered: 3,
} as const;

type PackageStage = keyof typeof STAGE_RANK;

const STAGE_TO_STATUS: Readonly<Record<PackageStage, OrderStatus>> = {
  packaged: 'picking',
  shipped: 'shipped',
  undelivered: 'undelivered',
  delivered: 'delivered',
};

export interface HbOrderCargo {
  provider: string | null;
  trackingNo: string;
  trackingUrl: string | null;
}

function isCancelledStatus(status: string): boolean {
  return status.trim().toLowerCase().startsWith('cancel');
}

function advanceStage(
  current: PackageStage | undefined,
  next: PackageStage,
): PackageStage {
  if (!current) return next;
  return STAGE_RANK[next] > STAGE_RANK[current] ? next : current;
}

const cents = (s: string) => Math.round(Number(s) * 100);
const fixed = (c: number) => (c / 100).toFixed(2);

/** Stable hash of what we store: includes status, sorted lines, and cargo. */
export function orderHash(
  lines: readonly HbOrderLine[],
  status: OrderStatus,
  cargo?: HbOrderCargo,
): string {
  const sorted = [...lines].sort((a, b) =>
    a.externalLineId.localeCompare(b.externalLineId),
  );
  return createHash('sha256')
    .update(
      JSON.stringify([
        status,
        sorted.map((l) => [l.externalLineId, l.quantity, l.lineTotal]),
        cargo ? [cargo.provider, cargo.trackingNo, cargo.trackingUrl] : null,
      ]),
    )
    .digest('hex');
}

function dedupeLines(lines: readonly HbOrderLine[]): HbOrderLine[] {
  const map = new Map<string, HbOrderLine>();
  for (const line of lines) {
    if (!map.has(line.externalLineId)) map.set(line.externalLineId, line);
  }
  return [...map.values()];
}

function addToMapSet(
  map: Map<string, Set<string>>,
  key: string,
  value: string,
): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function addLineToOrderMap(
  map: Map<string, Map<string, HbOrderLine>>,
  line: HbOrderLine,
): void {
  let byId = map.get(line.orderNumber);
  if (!byId) {
    byId = new Map<string, HbOrderLine>();
    map.set(line.orderNumber, byId);
  }
  if (!byId.has(line.externalLineId)) byId.set(line.externalLineId, line);
}

interface PreparedOrder {
  orderNumber: string;
  status: OrderStatus;
  orderedAt: Date;
  currency: string;
  lines: HbOrderLine[];
  cargo?: HbOrderCargo;
}

/**
 * INT-HB-03: reads Hepsiburada OMS order lists (open lines, packages, shipped,
 * undelivered, delivered, cancelled) and imports them as local orders, one per
 * order number. Re-runs are idempotent (external refs); a newer status moves
 * the order through the ORD-02 table. Lines link to local variants through the
 * Hepsiburada SKUs stored by INT-HB-01; unlinked lines are counted
 * (`linesUnmatched`). No customer data is imported.
 */
@Injectable()
export class HepsiburadaOrdersSync implements OnModuleInit {
  /** Page limits exposed as instance fields for tests. */
  openLimit = OPEN_LIMIT;
  packagesLimit = PACKAGES_LIMIT;
  stageLimit = STAGE_LIMIT;
  cancelledLimit = CANCELLED_LIMIT;
  maxPages = MAX_PAGES;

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

    const openByOrder = new Map<string, Map<string, HbOrderLine>>();
    const pkgLinesByOrder = new Map<string, Map<string, HbOrderLine>>();
    const packagesByNumber = new Map<string, HbPackage>();
    const packageStage = new Map<string, PackageStage>();
    const orderPackages = new Map<string, Set<string>>();
    const inStageList = new Set<string>();
    const cancelledOrders = new Set<string>();
    const taintedOrders = new Set<string>();

    // 1. Open lines
    await this.paginateAll(
      ctx,
      this.openLimit,
      (offset, limit) =>
        this.adapter.listOpenOrderLines(ctx.credentials, {
          from,
          to: now,
          offset,
          limit,
        }),
      (res) => {
        ctx.stats.skipped += res.badUnknownCount;
        for (const bad of res.badOrderNumbers) taintedOrders.add(bad);
        for (const line of res.lines) addLineToOrderMap(openByOrder, line);
      },
    );

    // 2. Packages
    await this.paginateAll(
      ctx,
      this.packagesLimit,
      (offset, limit) =>
        this.adapter.listPackages(ctx.credentials, {
          from,
          to: now,
          offset,
          limit,
        }),
      (res) => {
        ctx.stats.skipped += res.badUnknownCount;
        for (const bad of res.badOrderNumbers) taintedOrders.add(bad);
        for (const pkg of res.packages) {
          if (!packagesByNumber.has(pkg.packageNumber)) {
            packagesByNumber.set(pkg.packageNumber, pkg);
          }
          packageStage.set(
            pkg.packageNumber,
            advanceStage(packageStage.get(pkg.packageNumber), 'packaged'),
          );
          for (const line of pkg.lines) {
            addToMapSet(orderPackages, line.orderNumber, pkg.packageNumber);
            addLineToOrderMap(pkgLinesByOrder, line);
          }
        }
      },
    );

    // 3. Shipped, undelivered, delivered package lists
    for (const stage of ['shipped', 'undelivered', 'delivered'] as const) {
      await this.paginateAll(
        ctx,
        this.stageLimit,
        (offset, limit) =>
          this.adapter.listPackagesByStage(ctx.credentials, stage, {
            from,
            to: now,
            offset,
            limit,
          }),
        (res) => {
          for (const ref of res.items) {
            packageStage.set(
              ref.packageNumber,
              advanceStage(packageStage.get(ref.packageNumber), stage),
            );
            for (const orderNumber of ref.orderNumbers) {
              addToMapSet(orderPackages, orderNumber, ref.packageNumber);
              inStageList.add(orderNumber);
            }
          }
        },
      );
    }

    // 4. Cancelled orders list
    await this.paginateAll(
      ctx,
      this.cancelledLimit,
      (offset, limit) =>
        this.adapter.listCancelledOrders(ctx.credentials, {
          from,
          to: now,
          offset,
          limit,
        }),
      (res) => {
        for (const orderNumber of res.orderNumbers) {
          cancelledOrders.add(orderNumber);
        }
      },
    );

    const allOrders = new Set<string>([
      ...openByOrder.keys(),
      ...orderPackages.keys(),
      ...cancelledOrders,
      ...taintedOrders,
    ]);

    const prepared: PreparedOrder[] = [];
    for (const orderNumber of allOrders) {
      if (taintedOrders.has(orderNumber)) {
        ctx.stats.skipped += 1;
        continue;
      }

      const openLines = openByOrder.has(orderNumber)
        ? [...openByOrder.get(orderNumber)!.values()]
        : [];
      const hasOpen = openLines.some((l) => !isCancelledStatus(l.status));
      const inOpen = openLines.length > 0;
      const inPackages = pkgLinesByOrder.has(orderNumber);
      const inStage = inStageList.has(orderNumber);
      const inCancelled = cancelledOrders.has(orderNumber);
      const pkgNumbers = orderPackages.get(orderNumber) ?? new Set<string>();

      const onlyOpen = inOpen && !inPackages && !inStage && !inCancelled;
      const onlyPackages = !inOpen && inPackages && !inStage && !inCancelled;

      let rawLines: HbOrderLine[];
      let usedDetail = false;
      if (onlyOpen) {
        rawLines = openLines;
      } else if (onlyPackages) {
        rawLines = [...pkgLinesByOrder.get(orderNumber)!.values()];
      } else {
        usedDetail = true;
        await ctx.takeRate();
        let detail;
        try {
          detail = await this.adapter.getOrderDetail(
            ctx.credentials,
            orderNumber,
          );
        } catch (e) {
          if (e instanceof SyncError && e.code === 'CHANNEL_REJECTED_404') {
            ctx.stats.skipped += 1;
            continue;
          }
          throw e;
        }
        if (detail.invalidLines > 0 || detail.lines.length === 0) {
          ctx.stats.skipped += 1;
          continue;
        }
        rawLines = dedupeLines(detail.lines);
      }

      let status: OrderStatus | null = null;
      if (hasOpen) {
        status = 'created';
      } else if (pkgNumbers.size > 0) {
        let minStage: PackageStage | null = null;
        for (const pkgNo of pkgNumbers) {
          const st = packageStage.get(pkgNo);
          if (!st) continue;
          if (!minStage || STAGE_RANK[st] < STAGE_RANK[minStage]) {
            minStage = st;
          }
        }
        status = minStage ? STAGE_TO_STATUS[minStage] : null;
      } else if (inCancelled) {
        if (
          rawLines.length > 0 &&
          rawLines.every((l) => isCancelledStatus(l.status))
        ) {
          status = 'cancelled';
        } else {
          status = null;
        }
      }

      if (status === null) {
        ctx.stats.skipped += 1;
        ctx.stats.statusUnknown = (ctx.stats.statusUnknown ?? 0) + 1;
        continue;
      }

      const lines =
        status === 'cancelled'
          ? rawLines
          : rawLines.filter((l) => !isCancelledStatus(l.status));

      if (lines.length === 0) {
        ctx.stats.skipped += 1;
        ctx.stats.statusUnknown = (ctx.stats.statusUnknown ?? 0) + 1;
        continue;
      }

      let cargo: HbOrderCargo | undefined;
      if (!hasOpen && pkgNumbers.size === 1) {
        const [onlyPkg] = pkgNumbers;
        const allInSinglePkg =
          !usedDetail ||
          lines.every(
            (l) =>
              (l.packageNumber === null &&
                l.status.trim().toLowerCase() !== 'open') ||
              l.packageNumber === onlyPkg,
          );
        const pkgInfo = allInSinglePkg
          ? packagesByNumber.get(onlyPkg)
          : undefined;
        if (pkgInfo && pkgInfo.barcode) {
          cargo = {
            provider: pkgInfo.cargoCompany || null,
            trackingNo: pkgInfo.barcode,
            trackingUrl: null,
          };
        }
      }

      const orderedAt = lines.reduce(
        (min, l) => (l.orderedAt.getTime() < min.getTime() ? l.orderedAt : min),
        lines[0].orderedAt,
      );

      prepared.push({
        orderNumber,
        status,
        orderedAt,
        currency: lines[0].currency,
        lines,
        cargo,
      });
    }

    if (prepared.length === 0) return;

    const skus = [
      ...new Set(prepared.flatMap((o) => o.lines.map((l) => l.hbSku))),
    ];
    const variantIds = await this.refs.localIdsByExternal(
      ctx.channelAccountId,
      'variant',
      skus,
    );

    for (const order of prepared) {
      await this.apply(order, ctx, variantIds);
    }
  }

  private async paginateAll<T extends { count: number }>(
    ctx: SyncContext,
    limit: number,
    fetchPage: (offset: number, limit: number) => Promise<T>,
    onPage: (res: T) => void,
  ): Promise<void> {
    let offset = 0;
    for (let page = 0; page < this.maxPages; page++) {
      await ctx.takeRate();
      const res = await fetchPage(offset, limit);
      onPage(res);
      if (res.count === 0 || res.count < limit) return;
      offset += res.count;
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }

  private async apply(
    order: PreparedOrder,
    ctx: SyncContext,
    variantIds: Map<string, string>,
  ): Promise<void> {
    const total = order.lines.reduce((n, l) => n + cents(l.lineTotal), 0);
    const r = await this.orders.applyChannelPackage(
      {
        companyId: ctx.companyId,
        channel: 'hepsiburada',
        channelAccountId: ctx.channelAccountId,
        externalOrderNo: order.orderNumber,
        status: order.status,
        currency: order.currency,
        subtotal: fixed(total),
        discountTotal: '0.00',
        channelDiscountTotal: '0.00',
        total: fixed(total),
        orderedAt: order.orderedAt,
        cargo: order.cargo,
        lines: order.lines.map((l) => ({
          externalLineId: l.externalLineId,
          barcode: l.hbSku,
          sku: l.merchantSku || l.hbSku,
          name: l.name,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discount: '0.00',
          vatRate: l.vatRate,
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
              payloadHash: orderHash(order.lines, order.status, order.cargo),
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
