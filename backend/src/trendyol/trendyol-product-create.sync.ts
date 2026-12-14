import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ChannelMappingService } from '../catalog/channel-mapping.service.js';
import { ImagesService } from '../catalog/images.service.js';
import { ProductsService } from '../catalog/products.service.js';
import type { TrendyolAdapter } from '../channels/trendyol.adapter.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { listingImageConfig, signListingImage } from './listing-image-url.js';
import {
  buildListingItems,
  MAX_IMAGES,
  type TrendyolCreateItem,
} from './listing-item.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';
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
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly mapping: ChannelMappingService,
    private readonly images: ImagesService,
    private readonly inventory: InventoryService,
    private readonly refs: ExternalRefsRepository,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<CreatePayload>(
      TRENDYOL_PRODUCT_CREATE,
      (payload, ctx) => this.run(ctx, payload.productIds),
      // One attempt: a repeated create is never sent on its own.
      { parse: parseCreatePayload, usesLiveApi: true, attempts: 1 },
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
    const stock = await this.inventory.availableTotals(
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
    const pictures = await this.images.listingImageIds(
      rows.map((r) => r.id),
      MAX_IMAGES,
    );
    const tenantId = TenantContext.requireTenantId();
    const brands = new Map<string, number | null>();
    const items: TrendyolCreateItem[] = [];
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
      const built = buildListingItems({
        ...row,
        brandId,
        categoryId: Number(target.categoryExternalId),
        attributes: target.attributes,
        imageUrls: (pictures.get(row.id) ?? []).map(
          (imageId) =>
            `${images.baseUrl}/api/listing-images/${signListingImage(images.secret, { tenantId, imageId })}`,
        ),
        variants: row.variants.map((v) => ({
          ...v,
          quantity: stock.get(v.id),
        })),
      });
      if (built.problems.length > 0) {
        incomplete += 1;
        stats.skipped += 1;
        continue;
      }
      items.push(...built.items);
    }
    if (incomplete > 0) stats.incomplete = incomplete;
    if (items.length === 0) return;

    await ctx.takeRate();
    const batchId = await this.adapter.createProducts(ctx.credentials, items);
    stats.pushSent = items.length;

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
