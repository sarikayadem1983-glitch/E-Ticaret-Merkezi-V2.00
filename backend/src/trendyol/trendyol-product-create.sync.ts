import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ChannelMappingService } from '../catalog/channel-mapping.service.js';
import { ImagesService } from '../catalog/images.service.js';
import { ProductsService } from '../catalog/products.service.js';
import type { TrendyolAdapter } from '../channels/trendyol.adapter.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { classifyFailure, SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { listingImageConfig, signListingImage } from './listing-image-url.js';
import {
  buildListingItems,
  type TrendyolCreateItem,
  variantImageIds,
} from './listing-item.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';
import { TrendyolSendLock } from './trendyol-send-lock.js';
import { TRENDYOL_PRICE_CHANNEL } from './trendyol-stock-price.sync.js';

export const TRENDYOL_PRODUCT_CREATE = 'trendyol.products.create';
export const MAX_CREATE_PRODUCTS = 20;
const BATCH_POLLS = 6;
const BATCH_POLL_MS = 2_000;

export type CreatePayload = { actorUserId: string; productIds: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCreatePayload(raw: unknown): CreatePayload {
  const { actorUserId, productIds } = (raw ?? {}) as Partial<CreatePayload>;
  if (
    typeof actorUserId !== 'string' ||
    !Array.isArray(productIds) ||
    productIds.length < 1 ||
    productIds.length > MAX_CREATE_PRODUCTS ||
    new Set(productIds).size !== productIds.length ||
    !productIds.every((id) => typeof id === 'string' && UUID.test(id))
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { actorUserId, productIds };
}

/**
 * INT-TY-01b-2: CREATES new products on Trendyol (live write, manual). A product
 * that is incomplete, or already linked to Trendyol, is skipped and counted.
 */
@Injectable()
export class TrendyolProductCreate implements OnModuleInit {
  private readonly logger = new Logger(TrendyolProductCreate.name);

  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly mapping: ChannelMappingService,
    private readonly images: ImagesService,
    private readonly inventory: InventoryService,
    private readonly refs: ExternalRefsRepository,
    private readonly locks: TrendyolSendLock,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<CreatePayload>(
      TRENDYOL_PRODUCT_CREATE,
      (payload, ctx) => this.run(ctx, payload.productIds),
      // One attempt: a repeated create is never sent on its own.
      {
        parse: parseCreatePayload,
        usesLiveApi: true,
        attempts: 1,
        once: true,
      },
    );
  }

  async run(ctx: SyncContext, productIds: string[]): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
    const images = listingImageConfig(process.env);
    if (!images) {
      throw new SyncError('SYNC_PUBLIC_IMAGES_NOT_CONFIGURED', 'permanent');
    }
    const stats = ctx.stats;
    const rows = await this.products.listingFor(
      ctx.companyId,
      productIds,
      TRENDYOL_PRICE_CHANNEL,
    );
    stats.processed += productIds.length;
    stats.skipped += productIds.length - rows.length;
    const variantIds = rows.flatMap((r) => r.variants.map((v) => v.id));
    const stock = await this.inventory.publishableTotals(
      ctx.companyId,
      variantIds,
    );
    if (stock === null) {
      throw new SyncError('STOCK_NOT_TRACKED', 'permanent');
    }
    const linked = await this.refs.externalIdsByLocal(
      ctx.channelAccountId,
      'variant',
      variantIds,
    );
    const pictures = await this.images.listingImages(rows.map((r) => r.id));
    const tenantId = TenantContext.requireTenantId();
    const brands = new Map<string, number | null>();
    const ready: TrendyolCreateItem[][] = [];
    let incomplete = 0;

    for (const row of rows) {
      if (row.variants.some((v) => linked.has(v.id))) {
        stats.skipped += 1;
        continue;
      }
      const target = await this.mapping.listingAttributes(
        row.id,
        row.categoryId,
        'trendyol',
      );
      let brandId: number | null = null;
      if (row.brandName) {
        if (!brands.has(row.brandName)) {
          await ctx.takeRate();
          brands.set(
            row.brandName,
            await this.adapter.findBrand(ctx.credentials, row.brandName),
          );
        }
        brandId = brands.get(row.brandName) ?? null;
      }
      if (!target || brandId === null) {
        incomplete += 1;
        stats.skipped += 1;
        continue;
      }
      const mine = pictures.filter((p) => p.productId === row.id);
      const imageIds = new Map(
        row.variants.map((v) => [v.id, variantImageIds(mine, v.id)]),
      );
      // Built before anything is listed: a broken picture stops the product here,
      // and the marketplace downloads a ready file.
      let readable = true;
      for (const imageId of new Set([...imageIds.values()].flat())) {
        try {
          await this.images.listingJpeg(imageId);
        } catch {
          readable = false;
          break;
        }
      }
      const built = buildListingItems({
        ...row,
        brandId,
        categoryId: Number(target.categoryExternalId),
        attributes: target.attributes,
        variants: row.variants.map((v) => ({
          ...v,
          quantity: stock.get(v.id),
          imageUrls: (imageIds.get(v.id) ?? []).map(
            (imageId) =>
              `${images.baseUrl}/api/listing-images/${signListingImage(images.secret, { tenantId, imageId })}`,
          ),
        })),
      });
      if (!readable || built.problems.length > 0) {
        incomplete += 1;
        stats.skipped += 1;
        continue;
      }
      ready.push(built.items);
    }
    if (incomplete > 0) stats.incomplete = incomplete;
    if (ready.length === 0) return;

    // Locks are taken last, with nothing but the POST after them: a job that
    // fails or is deferred earlier leaves no barcode locked.
    await ctx.takeRate();
    const items: TrendyolCreateItem[] = [];
    for (const product of ready) {
      const barcodes = product.map((i) => i.barcode);
      if (await this.locks.take(ctx.channelAccountId, barcodes)) {
        items.push(...product);
      } else {
        stats.recentlySent = (stats.recentlySent ?? 0) + 1;
        stats.skipped += 1;
      }
    }
    if (items.length === 0) return;
    const release = () =>
      this.locks.release(
        ctx.channelAccountId,
        items.map((i) => i.barcode),
      );

    let batchId: string;
    try {
      batchId = await this.adapter.createProducts(ctx.credentials, items);
    } catch (error) {
      // Refused outright (or never sent): the barcodes may be sent again. After a
      // timeout or a network error the outcome is unknown, so they stay locked.
      if (classifyFailure(error).kind !== 'transient') {
        await release();
      }
      throw error;
    }
    stats.pushSent = items.length;
    this.logger.log(
      `Sync job ${ctx.syncJobId}: Trendyol create batch ${batchId}, ${items.length} item(s)`,
    );

    // After the write nothing may fail the job (no retry, no second send).
    for (let i = 0; i < BATCH_POLLS; i += 1) {
      await sleep(BATCH_POLL_MS);
      let result;
      try {
        await ctx.takeRate();
        result = await this.adapter.getContentBatchStatus(
          ctx.credentials,
          batchId,
        );
      } catch {
        break;
      }
      if (!result.completed) continue;
      stats.pushSucceeded = result.succeeded;
      stats.pushFailed = result.failed;
      // Everything refused: the data can be corrected and sent again at once.
      if (result.succeeded === 0 && result.failed === items.length) {
        await release().catch(() => undefined);
      }
      return;
    }
    stats.pushPending = items.length;
  }
}

/** Same selection → same key, so a double click returns the same job. */
export function createKey(
  productIds: readonly string[],
  now = new Date(),
): string {
  const selection = createHash('sha256')
    .update([...productIds].sort().join(','))
    .digest('hex')
    .slice(0, 16);
  return `product-create:${selection}:${now.toISOString().slice(0, 16)}`;
}
