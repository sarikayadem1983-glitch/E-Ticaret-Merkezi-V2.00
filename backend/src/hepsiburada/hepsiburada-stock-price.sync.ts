import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import {
  HepsiburadaAdapter,
  type InventoryItem,
} from '../channels/hepsiburada.adapter.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';

export const HB_STOCK_PRICE_PULL = 'hepsiburada.stock-price.pull';
export const HB_STOCK_PRICE_PUSH = 'hepsiburada.stock-price.push';
/** Price channel code for Hepsiburada sale prices. */
export const HB_PRICE_CHANNEL = 'hepsiburada';
export const MAX_PUSH_VARIANTS = 50;
const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
const POLLS = 6;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
 * INT-HB-02. Pull reads price and stock of already linked listings (INT-HB-01)
 * into local data (price channel `hepsiburada`, opening stock once; nothing is
 * written to Hepsiburada). Push WRITES local publishable stock (on hand −
 * reserved − safety stock) and the local `hepsiburada` price of the selected
 * variants (max 50, user started).
 * Push sends only variants linked to a Hepsiburada SKU and with a local price
 * and known local stock; others are skipped (stock is never sent as 0 by guess).
 * It runs once (no retry after a write); polling problems leave items pending.
 */
@Injectable()
export class HepsiburadaStockPriceSync implements OnModuleInit {
  /** Wait between upload result polls (ms); tests set it to 0. */
  pollMs = 5_000;

  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly inventory: InventoryService,
    private readonly refs: ExternalRefsRepository,
    private readonly adapter: HepsiburadaAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<ActorPayload>(
      HB_STOCK_PRICE_PULL,
      (payload, ctx) => this.pull(ctx, payload.actorUserId),
      { parse: parseActorPayload, usesLiveApi: true, attempts: 3 },
    );
    this.sync.registerKind<PushPayload>(
      HB_STOCK_PRICE_PUSH,
      (payload, ctx) => this.push(ctx, payload.variantIds),
      { parse: parsePushPayload, usesLiveApi: true, attempts: 1 },
    );
  }

  private guard(ctx: SyncContext) {
    if (ctx.channel !== 'hepsiburada')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
  }

  async pull(ctx: SyncContext, actorUserId: string): Promise<void> {
    this.guard(ctx);
    const seen = new Set<string>();
    let offset = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const { items, count } = await this.adapter.page(
        ctx.credentials,
        'listings',
        { page, offset, size: PAGE_SIZE },
      );
      if (!count) return;
      offset += count;
      ctx.stats.skipped += count - items.length;
      const linked = await this.refs.localIdsByExternal(
        ctx.channelAccountId,
        'variant',
        items.map((i) => i.hbSku),
      );
      for (const item of items) {
        if (seen.has(item.hbSku)) continue;
        seen.add(item.hbSku);
        const localId = linked.get(item.hbSku);
        if (!localId) {
          ctx.stats.skipped += 1;
          continue;
        }
        if (item.price !== undefined) {
          const r = await this.products.setPriceFromChannel(
            ctx.companyId,
            localId,
            HB_PRICE_CHANNEL,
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
    const skus = await this.refs.externalIdsByLocal(
      ctx.channelAccountId,
      'variant',
      variantIds,
    );
    const prices = await this.products.channelPrices(
      ctx.companyId,
      variantIds,
      HB_PRICE_CHANNEL,
    );
    const items: InventoryItem[] = [];
    for (const variantId of variantIds) {
      stats.processed += 1;
      const hbSku = skus.get(variantId);
      const stock = available.get(variantId);
      const price = prices.get(variantId);
      const priceCents =
        price === undefined ? NaN : Math.round(Number(price) * 100);
      if (
        !hbSku ||
        stock === undefined ||
        !Number.isFinite(priceCents) ||
        priceCents <= 0
      ) {
        stats.skipped += 1;
        continue;
      }
      items.push({
        hepsiburadaSku: hbSku,
        availableStock: Math.max(0, Math.trunc(stock)),
        price: priceCents / 100,
      });
    }
    if (items.length === 0) return;

    await ctx.takeRate();
    const uploadId = await this.adapter.updateInventory(ctx.credentials, items);
    stats.pushSent = items.length;

    // After the write nothing may fail the job (no second send).
    const sent = new Set(items.map((i) => i.hepsiburadaSku));
    for (let i = 0; i < POLLS; i += 1) {
      await sleep(this.pollMs);
      let result;
      try {
        await ctx.takeRate();
        result = await this.adapter.uploadResult(ctx.credentials, uploadId);
      } catch {
        break;
      }
      const mine = [...sent].map((s) => result.items.get(s) ?? 'PENDING');
      if (!result.completed || mine.includes('PENDING')) continue;
      stats.pushSucceeded = mine.filter((m) => m === 'SUCCESS').length;
      stats.pushFailed = mine.filter((m) => m === 'FAILED').length;
      return;
    }
    stats.pushPending = items.length;
  }
}
