import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import { N11Adapter, type N11StockPriceItem } from '../channels/n11.adapter.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const N11_STOCK_PRICE_PULL = 'n11.stock-price.pull';
export const N11_STOCK_PRICE_PUSH = 'n11.stock-price.push';
/** Price channel code for n11 sale prices. */
export const N11_PRICE_CHANNEL = 'n11';
export const MAX_PUSH_VARIANTS = 50;
/**
 * A local price further than this factor from n11's current sale price
 * is not sent (likely a wrong unit/typo); the variant is counted in priceGuard.
 */
export const MAX_PRICE_FACTOR = 2;
const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
const POLLS = 6;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cents = (s: string) => Math.round(Number(s) * 100);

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
 * INT-N11-02. Pull reads price and stock of already linked listings (INT-N11-01)
 * into local data (price channel `n11`, opening stock once; nothing is
 * written to n11). Push WRITES local publishable stock (on hand − reserved −
 * safety stock) and the local `n11` price of the selected variants
 * (max 50, user started).
 * Push sends only variants linked to a n11 SKU and with a local price
 * and known local stock; others are skipped (stock is never sent as 0 by guess).
 * Before writing, each SKU's current n11 listing is read: missing or non-TL
 * listings and prices further than MAX_PRICE_FACTOR from n11's salePrice are
 * skipped; listPrice is max(n11 listPrice, salePrice) so n11 never receives
 * listPrice < salePrice.
 * It runs once (no retry after a write); polling problems leave items pending.
 */
@Injectable()
export class N11StockPriceSync implements OnModuleInit {
  /** Wait between upload result polls (ms); tests set it to 0. */
  pollMs = 5_000;

  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: N11Adapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<ActorPayload>(
      N11_STOCK_PRICE_PULL,
      (payload, ctx) => this.pull(ctx, payload.actorUserId),
      { parse: parseActorPayload, usesLiveApi: true, attempts: 3 },
    );
    this.sync.registerKind<PushPayload>(
      N11_STOCK_PRICE_PUSH,
      (payload, ctx) => this.push(ctx, payload.variantIds),
      { parse: parsePushPayload, usesLiveApi: true, attempts: 1 },
    );
  }

  private guard(ctx: SyncContext) {
    if (ctx.channel !== 'n11')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
  }

  async pull(ctx: SyncContext, actorUserId: string): Promise<void> {
    this.guard(ctx);
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const { items, count } = await this.adapter.page(ctx.credentials, {
        page,
        size: PAGE_SIZE,
      });
      if (!count) return;
      ctx.stats.skipped += count - items.length;
      const linked = await this.refs.localIdsByExternal(
        ctx.channelAccountId,
        'variant',
        items.map((i) => i.n11Id),
      );
      for (const item of items) {
        if (seen.has(item.n11Id)) continue;
        seen.add(item.n11Id);
        const localId = linked.get(item.n11Id);
        if (!localId) {
          ctx.stats.skipped += 1;
          continue;
        }
        if (item.price !== undefined) {
          const r = await this.products.setPriceFromChannel(
            ctx.companyId,
            localId,
            N11_PRICE_CHANNEL,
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
    const linked = await this.refs.externalIdsByLocal(
      ctx.channelAccountId,
      'variant',
      variantIds,
    );
    // n11 identifies an item by its stock code = the local variant SKU.
    const details = await this.products.profitVariantsByIds(
      variantIds.filter((id) => linked.has(id)),
    );
    const prices = await this.products.channelPrices(
      ctx.companyId,
      variantIds,
      N11_PRICE_CHANNEL,
    );
    const items: N11StockPriceItem[] = [];
    const seenStockCodes = new Set<string>();
    for (const variantId of variantIds) {
      stats.processed += 1;
      const stockCode = linked.has(variantId)
        ? details.get(variantId)?.sku
        : undefined;
      const stock = available.get(variantId);
      const price = prices.get(variantId);
      const saleCents =
        price === undefined ? NaN : Math.round(Number(price) * 100);
      if (
        !stockCode ||
        stock === undefined ||
        !Number.isFinite(saleCents) ||
        saleCents <= 0 ||
        seenStockCodes.has(stockCode)
      ) {
        stats.skipped += 1;
        continue;
      }
      await ctx.takeRate();
      const listing = await this.adapter.getListing(ctx.credentials, stockCode);
      if (!listing || listing.currency !== 'TL') {
        stats.skipped += 1;
        continue;
      }
      const currentSaleCents =
        listing.salePrice !== null ? cents(listing.salePrice) : null;
      if (
        currentSaleCents !== null &&
        currentSaleCents > 0 &&
        (saleCents > currentSaleCents * MAX_PRICE_FACTOR ||
          saleCents * MAX_PRICE_FACTOR < currentSaleCents)
      ) {
        stats.priceGuard = (stats.priceGuard ?? 0) + 1;
        stats.skipped += 1;
        continue;
      }
      const listCents = Math.max(
        listing.listPrice !== null ? cents(listing.listPrice) : 0,
        saleCents,
      );
      seenStockCodes.add(stockCode);
      items.push({
        stockCode,
        quantity: Math.max(0, Math.trunc(stock)),
        salePrice: saleCents / 100,
        listPrice: listCents / 100,
      });
    }
    if (items.length === 0) return;

    await ctx.takeRate();
    const taskId = await this.adapter.updateStockPrice(ctx.credentials, items);
    stats.pushSent = items.length;

    // After the write nothing may fail the job (no second send).
    const sent = new Set(items.map((i) => i.stockCode));
    for (let i = 0; i < POLLS; i += 1) {
      await sleep(this.pollMs);
      let result;
      try {
        await ctx.takeRate();
        result = await this.adapter.taskResult(ctx.credentials, taskId);
      } catch {
        continue;
      }
      if (result.state === 'REJECTED') {
        stats.pushSucceeded = 0;
        stats.pushFailed = items.length;
        return;
      }
      if (result.state !== 'DONE') continue;
      const mine = [...sent].map((s) => result.items.get(s) ?? 'PENDING');
      if (mine.includes('PENDING')) continue;
      stats.pushSucceeded = mine.filter((m) => m === 'SUCCESS').length;
      stats.pushFailed = mine.filter((m) => m === 'FAILED').length;
      return;
    }
    stats.pushPending = items.length;
  }
}
