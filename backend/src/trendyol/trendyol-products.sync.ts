import { createHash } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ImagesService } from '../catalog/images.service.js';
import { ProductsService } from '../catalog/products.service.js';
import {
  TrendyolAdapter,
  type TrendyolProduct,
  PRODUCT_SOURCES,
  PRODUCT_MAX_PAGES,
  PRODUCT_PAGE_MAX,
  PRODUCT_IMAGES_MAX,
} from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { TrendyolImageDownloader } from './trendyol-image-downloader.js';

export const TRENDYOL_PRODUCTS_PULL = 'trendyol.products.pull';
/** Pull + match, then create draft local products for what is still unmatched. */
export const TRENDYOL_PRODUCTS_IMPORT = 'trendyol.products.import';

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VAT_RATES = new Set(['0', '1', '10', '20']);

export interface ImportPayload {
  /** User who started it; recorded as the audit actor of created products. */
  actorUserId: string;
  /** Create at most this many draft products; absent = import everything. */
  limit?: number;
}

export const MAX_IMPORT_LIMIT = 5000;

export function parseImportPayload(raw: unknown): ImportPayload {
  const r = raw as { actorUserId?: unknown; limit?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).some((k) => k !== 'actorUserId' && k !== 'limit') ||
    typeof r.actorUserId !== 'string' ||
    !UUID_RE.test(r.actorUserId)
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  if (!('limit' in r)) return { actorUserId: r.actorUserId };
  if (
    typeof r.limit !== 'number' ||
    !Number.isInteger(r.limit) ||
    r.limit < 1 ||
    r.limit > MAX_IMPORT_LIMIT
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { actorUserId: r.actorUserId, limit: r.limit };
}

export interface NewProduct {
  name: string;
  vatRate: string | null;
  status: 'draft' | 'active';
  variants: { sku: string; barcode: string }[];
  /** Image URLs of the group (first item with images wins; deduplicated, capped). */
  images: string[];
}

/** True when Trendyol reports the product as approved, not archived, and on sale. */
export function isTrendyolProductActive(p: TrendyolProduct): boolean {
  return p.approved === true && p.archived !== true && p.onSale !== false;
}

/**
 * Groups unmatched Trendyol items into local products: one product per
 * productMainId (else per barcode). SKU = stock code, or the barcode when
 * there is none. Status is 'active' when any variant in the group is approved,
 * not archived, and on sale on Trendyol; otherwise 'draft'. Items whose SKU or
 * barcode is already taken locally (also by deleted variants), or repeats inside
 * the batch, are left out; a group that loses all items is dropped.
 */
export function planNewProducts(
  items: readonly TrendyolProduct[],
  taken: { skus: Set<string>; barcodes: Set<string> },
): { products: NewProduct[]; skipped: number } {
  const groups = new Map<string, NewProduct>();
  const seenSku = new Set<string>();
  const seenBarcode = new Set<string>();
  let skipped = 0;
  for (const it of items) {
    const sku = (it.stockCode ?? it.barcode).slice(0, 100);
    const key = sku.toLowerCase();
    if (
      taken.skus.has(key) ||
      taken.barcodes.has(it.barcode) ||
      seenSku.has(key) ||
      seenBarcode.has(it.barcode)
    ) {
      skipped += 1;
      continue;
    }
    seenSku.add(key);
    seenBarcode.add(it.barcode);
    const groupKey = it.productMainId ?? `barcode:${it.barcode}`;
    const itemActive = isTrendyolProductActive(it);
    let g = groups.get(groupKey);
    if (!g) {
      const vat = it.vatRate === null ? null : String(it.vatRate);
      g = {
        name: (it.title ?? sku).slice(0, 250),
        vatRate: vat !== null && VAT_RATES.has(vat) ? vat : null,
        status: itemActive ? 'active' : 'draft',
        variants: [],
        images: [],
      };
      groups.set(groupKey, g);
    } else if (itemActive) {
      g.status = 'active';
    }
    g.variants.push({ sku, barcode: it.barcode });
    for (const url of it.images) {
      if (g.images.length < PRODUCT_IMAGES_MAX && !g.images.includes(url)) {
        g.images.push(url);
      }
    }
  }
  return { products: [...groups.values()], skipped };
}
export const TRENDYOL_ADAPTER = Symbol('TRENDYOL_ADAPTER');

/** V2 filterProducts maximum page size (R-32). */
export const PAGE_SIZE = PRODUCT_PAGE_MAX;
/** V2 limit page × size ≤ 10000: 100 pages × 100 = 10k products per source and run. */
export const MAX_PAGES = PRODUCT_MAX_PAGES;

export type PullPayload = Record<string, never>;

export function parsePullPayload(raw: unknown): PullPayload {
  if (
    raw === null ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length > 0
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return {};
}

/** Stable hash of the fields we keep, so an unchanged product is "unchanged". */
export function productHash(p: TrendyolProduct): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        p.barcode,
        p.stockCode,
        p.title,
        p.productMainId,
        p.approved,
        p.lastUpdateDate?.getTime() ?? null,
      ]),
    )
    .digest('hex');
}

/**
 * Picks the local variant for each Trendyol product: barcode (exact) first,
 * then stock code = SKU (case-insensitive) when exactly one variant has it.
 * Never guesses: an ambiguous SKU stays unmatched.
 */
export function pickMatches(
  items: readonly TrendyolProduct[],
  variants: readonly { id: string; sku: string; barcode: string | null }[],
): Map<string, string> {
  const byBarcode = new Map<string, string>();
  const bySku = new Map<string, string | null>();
  for (const v of variants) {
    if (v.barcode) byBarcode.set(v.barcode, v.id);
    const k = v.sku.toLowerCase();
    bySku.set(k, bySku.has(k) ? null : v.id);
  }
  const out = new Map<string, string>();
  for (const it of items) {
    const id =
      byBarcode.get(it.barcode) ??
      (it.stockCode ? bySku.get(it.stockCode.toLowerCase()) : undefined);
    if (id) out.set(it.barcode, id);
  }
  return out;
}

/**
 * INT-TY-01a: pulls the seller's Trendyol products (read-only) and links each
 * one to a local variant via channel_external_refs. Nothing is written to
 * Trendyol. Unmatched products keep a ref without a local id and are counted
 * as `skipped`.
 */
@Injectable()
export class TrendyolProductsSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly images: ImagesService,
    private readonly downloader: TrendyolImageDownloader,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<PullPayload>(
      TRENDYOL_PRODUCTS_PULL,
      (_payload, ctx) => this.run(ctx),
      { parse: parsePullPayload, usesLiveApi: true, attempts: 3 },
    );
    this.sync.registerKind<ImportPayload>(
      TRENDYOL_PRODUCTS_IMPORT,
      (payload, ctx) => this.run(ctx, payload.actorUserId, payload.limit),
      { parse: parseImportPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  /**
   * `createFor` set → unmatched items become draft local products (audit
   * actor); `limit` caps how many products are created and ends the pull as
   * soon as it is reached.
   */
  async run(
    ctx: SyncContext,
    createFor?: string,
    limit?: number,
  ): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
    let remaining = limit ?? Number.POSITIVE_INFINITY;
    for (const source of PRODUCT_SOURCES) {
      let page = 0;
      let totalPages = 1;
      while (page < totalPages && page < MAX_PAGES && remaining > 0) {
        await ctx.takeRate();
        const res = await this.adapter.listProducts(
          ctx.credentials,
          page,
          PAGE_SIZE,
          source,
        );
        totalPages = res.totalPages;
        const unmatched = await this.processPage(res.items, ctx, createFor);
        if (createFor !== undefined && unmatched.length > 0) {
          remaining -= await this.createMissing(
            unmatched,
            ctx,
            createFor,
            remaining,
          );
        }
        page += 1;
      }
    }
  }

  /**
   * Creates draft products for unmatched items and links their refs. Each
   * product is its own transaction; a crash between create and link leaves a
   * product whose barcode the next run matches (no duplicate).
   */
  private async createMissing(
    unmatched: readonly { item: TrendyolProduct; refId: string }[],
    ctx: SyncContext,
    actorUserId: string,
    maxProducts: number,
  ): Promise<number> {
    const items = unmatched.map((u) => u.item);
    const taken = await this.products.takenIdentifiers(
      items.map((i) => (i.stockCode ?? i.barcode).slice(0, 100)),
      items.map((i) => i.barcode),
    );
    const plan = planNewProducts(items, taken);
    const refByBarcode = new Map(
      unmatched.map((u) => [u.item.barcode, u.refId]),
    );
    const toCreate = plan.products.slice(0, maxProducts);
    for (const p of toCreate) {
      const { images, ...input } = p;
      const created = await this.products.createFromChannel(
        ctx.companyId,
        input,
        actorUserId,
      );
      await this.attachImages(ctx, created.id, images, actorUserId);
      for (const v of created.variants) {
        const refId = v.barcode ? refByBarcode.get(v.barcode) : undefined;
        if (refId) {
          await ctx.linkLocal(refId, v.id);
          ctx.stats.skipped -= 1;
          ctx.stats.updated += 1;
        }
      }
    }
    return toCreate.length;
  }

  /**
   * Downloads the product's images and attaches them to the new draft product.
   * A failure never stops the run: it is counted as `imagesFailed`. Skipped when
   * the product already has images (re-run safe).
   */
  private async attachImages(
    ctx: SyncContext,
    productId: string,
    urls: readonly string[],
    actorUserId: string,
  ): Promise<void> {
    if (urls.length === 0) return;
    try {
      if (await this.images.hasImages(productId)) return;
    } catch {
      ctx.stats.imagesFailed = (ctx.stats.imagesFailed ?? 0) + urls.length;
      return;
    }
    for (const url of urls) {
      try {
        const bytes = await this.downloader.download(url);
        const added = await this.images.addFromChannel(
          ctx.companyId,
          productId,
          bytes,
          actorUserId,
        );
        if (added) ctx.stats.imagesAdded = (ctx.stats.imagesAdded ?? 0) + 1;
      } catch {
        ctx.stats.imagesFailed = (ctx.stats.imagesFailed ?? 0) + 1;
      }
    }
  }

  /** Links matches and promotes linked draft products that are active on Trendyol; returns unmatched items. */
  private async processPage(
    items: readonly TrendyolProduct[],
    ctx: SyncContext,
    actorUserId?: string,
  ): Promise<{ item: TrendyolProduct; refId: string }[]> {
    const unmatched: { item: TrendyolProduct; refId: string }[] = [];
    if (items.length === 0) return unmatched;
    const variants = await this.products.matchVariantsForChannel(
      ctx.companyId,
      [...new Set(items.map((i) => i.barcode))],
      [...new Set(items.flatMap((i) => (i.stockCode ? [i.stockCode] : [])))],
    );
    const matches = pickMatches(items, variants);
    const activeLinkedVariantIds: string[] = [];
    for (const item of items) {
      const claim = await ctx.claim({
        entityType: 'variant',
        externalId: item.barcode,
        externalUpdatedAt: item.lastUpdateDate,
        payloadHash: productHash(item),
      });
      const localId = claim.localId ?? matches.get(item.barcode) ?? null;
      if (claim.localId === null && localId) {
        await ctx.linkLocal(claim.refId, localId);
      } else if (claim.localId === null) {
        ctx.stats.skipped += 1;
        unmatched.push({ item, refId: claim.refId });
      }
      if (localId && isTrendyolProductActive(item)) {
        activeLinkedVariantIds.push(localId);
      }
    }
    if (activeLinkedVariantIds.length > 0) {
      await this.products.activateDraftsFromChannel(
        ctx.companyId,
        activeLinkedVariantIds,
        actorUserId ?? null,
      );
    }
    return unmatched;
  }
}
