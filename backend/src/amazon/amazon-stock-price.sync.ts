import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const AMAZON_STOCK_PRICE_PULL = 'amazon.stock-price.pull';
export const AMAZON_STOCK_PRICE_PUSH = 'amazon.stock-price.push';
/** Price channel code for Amazon sale prices. */
export const AMAZON_PRICE_CHANNEL = 'amazon';
export const MAX_PUSH_VARIANTS = 50;
const PAGE_SIZE = 20;
const MAX_PAGES = 2000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ActorPayload {
  actorUserId: string;
}
export interface PushPayload extends ActorPayload {
  variantIds: string[];
}

export function parseActorPayload(raw: unknown): ActorPayload {
  const r = raw as { actorUserId?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).length !== 1 ||
    typeof r.actorUserId !== 'string' ||
    !UUID_RE.test(r.actorUserId)
  )
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  return { actorUserId: r.actorUserId };
}

export function parsePushPayload(raw: unknown): PushPayload {
  const r = raw as { actorUserId?: unknown; variantIds?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).length !== 2 ||
    typeof r.actorUserId !== 'string' ||
    !UUID_RE.test(r.actorUserId) ||
    !Array.isArray(r.variantIds) ||
    r.variantIds.length === 0 ||
    r.variantIds.length > MAX_PUSH_VARIANTS ||
    !r.variantIds.every((v) => typeof v === 'string' && UUID_RE.test(v)) ||
    new Set(r.variantIds).size !== r.variantIds.length
  )
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  return { actorUserId: r.actorUserId, variantIds: r.variantIds as string[] };
}

/**
 * INT-AMZ-02. Pull reads price and stock of already linked listings (INT-AMZ-01)
 * into local data (price channel `amazon`, opening stock once; nothing is
 * written to Amazon). Push WRITES local publishable stock (on hand −
 * reserved − safety stock) and the local `amazon` price of the selected
 * variants (max 50, user started), one Listings Items
 * PATCH per SKU; Amazon answers each synchronously. Only variants linked to an
 * Amazon SKU with a local price and known local stock are sent; others are
 * skipped. One run only (no retry after a write).
 */
@Injectable()
export class AmazonStockPriceSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: AmazonAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<ActorPayload>(
      AMAZON_STOCK_PRICE_PULL,
      (payload, ctx) => this.pull(ctx, payload.actorUserId),
      { parse: parseActorPayload, usesLiveApi: true, attempts: 3 },
    );
    this.sync.registerKind<PushPayload>(
      AMAZON_STOCK_PRICE_PUSH,
      (payload, ctx) => this.push(ctx, payload.variantIds),
      { parse: parsePushPayload, usesLiveApi: true, attempts: 1 },
    );
  }

  private guard(ctx: SyncContext) {
    if (ctx.channel !== 'amazon')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
  }

  async pull(ctx: SyncContext, actorUserId: string): Promise<void> {
    this.guard(ctx);
    const seen = new Set<string>();
    let token: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const res = await this.adapter.listings(ctx.credentials, {
        pageSize: PAGE_SIZE,
        pageToken: token,
      });
      ctx.stats.skipped += res.count - res.items.length;
      const linked = await this.refs.localIdsByExternal(
        ctx.channelAccountId,
        'variant',
        res.items.map((i) => i.sku),
      );
      for (const item of res.items) {
        if (seen.has(item.sku)) continue;
        seen.add(item.sku);
        const localId = linked.get(item.sku);
        if (!localId) {
          ctx.stats.skipped += 1;
          continue;
        }
        if (item.price !== undefined) {
          const r = await this.products.setPriceFromChannel(
            ctx.companyId,
            localId,
            AMAZON_PRICE_CHANNEL,
            item.price,
            'TRY',
            actorUserId,
          );
          if (r === 'created' || r === 'updated')
            ctx.stats.pricesSet = (ctx.stats.pricesSet ?? 0) + 1;
        }
        if (item.stock !== undefined) {
          const r = await this.inventory.openingFromChannel(
            ctx.companyId,
            localId,
            item.stock,
            ctx.syncJobId,
            actorUserId,
          );
          if (r === 'created')
            ctx.stats.stockSeeded = (ctx.stats.stockSeeded ?? 0) + 1;
          else if (r === 'exists')
            ctx.stats.stockKept = (ctx.stats.stockKept ?? 0) + 1;
          else if (r === 'no_warehouse') ctx.stats.skipped += 1;
        }
      }
      if (!res.nextToken) return;
      token = res.nextToken;
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }

  async push(ctx: SyncContext, variantIds: string[]): Promise<void> {
    this.guard(ctx);
    const stats = ctx.stats;
    const available = await this.inventory.publishableTotals(
      ctx.companyId,
      variantIds,
    );
    if (available === null)
      throw new SyncError('STOCK_NOT_TRACKED', 'permanent');
    const skus = await this.refs.externalIdsByLocal(
      ctx.channelAccountId,
      'variant',
      variantIds,
    );
    const prices = await this.products.channelPrices(
      ctx.companyId,
      variantIds,
      AMAZON_PRICE_CHANNEL,
    );
    for (const variantId of variantIds) {
      stats.processed += 1;
      const sku = skus.get(variantId);
      const stock = available.get(variantId);
      const price = prices.get(variantId);
      const priceValue = price === undefined ? NaN : Number(price);
      if (
        !sku ||
        stock === undefined ||
        !Number.isFinite(priceValue) ||
        priceValue <= 0
      ) {
        stats.skipped += 1;
        continue;
      }
      await ctx.takeRate();
      let result;
      try {
        result = await this.adapter.updateListing(ctx.credentials, {
          sku,
          quantity: Math.max(0, Math.trunc(stock)),
          price: Math.round(priceValue * 100) / 100,
        });
      } catch (e) {
        // A failed call must not resend the ones already written: count it and go on.
        if (e instanceof SyncError && e.kind === 'auth') throw e;
        stats.pushFailed = (stats.pushFailed ?? 0) + 1;
        continue;
      }
      if (result === 'ACCEPTED') {
        stats.pushSent = (stats.pushSent ?? 0) + 1;
        stats.pushSucceeded = (stats.pushSucceeded ?? 0) + 1;
      } else if (result === 'INVALID') {
        stats.pushSent = (stats.pushSent ?? 0) + 1;
        stats.pushFailed = (stats.pushFailed ?? 0) + 1;
      } else {
        stats.skipped += 1;
      }
    }
  }
}
