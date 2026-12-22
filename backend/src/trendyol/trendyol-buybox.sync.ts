import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import { ChannelBuyboxService } from '../channel-buybox/channel-buybox.service.js';
import {
  BUYBOX_BATCH_MAX,
  TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import {
  ExternalRefsRepository,
  type LinkedExternalRef,
} from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import {
  parsePullPayload,
  type PullPayload,
  TRENDYOL_ADAPTER,
} from './trendyol-products.sync.js';

export const TRENDYOL_BUYBOX_PULL = 'trendyol.buybox.pull';
/** Upper bound on linked variants checked in one run. */
export const MAX_BUYBOX_VARIANTS = 5000;

const REF_PAGE_SIZE = 200;
/** Consecutive rejected batches after which the run gives up (the request itself is wrong). */
const MAX_REJECTED_IN_A_ROW = 5;

const isRejected = (e: unknown): e is SyncError =>
  e instanceof SyncError && e.code.startsWith('CHANNEL_REJECTED_');

export const parseBuyboxPayload = parsePullPayload;

/**
 * Reads Trendyol Buybox status for linked variants in batches of at most 10
 * barcodes (read-only towards Trendyol) and upserts the results via
 * ChannelBuyboxService. Never writes prices to Trendyol.
 */
@Injectable()
export class TrendyolBuyboxSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly refs: ExternalRefsRepository,
    private readonly buybox: ChannelBuyboxService,
    private readonly products: ProductsService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<PullPayload>(
      TRENDYOL_BUYBOX_PULL,
      (_payload, ctx) => this.run(ctx),
      { parse: parseBuyboxPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(
    ctx: SyncContext,
    now: () => Date = () => new Date(),
  ): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }

    const all = await this.collectRefs(ctx);
    const refs = all.slice(0, MAX_BUYBOX_VARIANTS);

    // A rejected batch must not hide the others: read on, then fail the job with that error.
    let rejected: SyncError | null = null;
    let rejectedInARow = 0;
    for (let i = 0; i < refs.length; i += BUYBOX_BATCH_MAX) {
      const batch = refs.slice(i, i + BUYBOX_BATCH_MAX);
      try {
        await this.processBatch(batch, ctx, now);
        rejectedInARow = 0;
      } catch (e) {
        if (!isRejected(e)) throw e;
        rejected ??= e;
        ctx.stats.skipped += batch.length;
        rejectedInARow += 1;
        if (rejectedInARow >= MAX_REJECTED_IN_A_ROW) break;
      }
    }
    if (rejected) throw rejected;
    if (all.length > refs.length) {
      throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
    }
  }

  /**
   * One ref per local variant. Several marketplace barcodes can be linked to the same variant
   * (matched by SKU), but `channel_buybox` holds one row per variant: the variant's own barcode
   * wins, otherwise the first ref. The others are counted as skipped.
   */
  private async collectRefs(ctx: SyncContext): Promise<LinkedExternalRef[]> {
    const byVariant = new Map<string, LinkedExternalRef>();
    let afterId: string | null = null;
    for (;;) {
      const page = await this.refs.linkedPage(
        ctx.channelAccountId,
        'variant',
        afterId,
        REF_PAGE_SIZE,
      );
      if (page.length === 0) break;
      const own = await this.products.barcodes([
        ...new Set(page.map((r) => r.localId)),
      ]);
      for (const ref of page) {
        if (!byVariant.has(ref.localId)) {
          byVariant.set(ref.localId, ref);
          continue;
        }
        ctx.stats.skipped += 1;
        if (own.get(ref.localId) === ref.externalId) {
          byVariant.set(ref.localId, ref);
        }
      }
      afterId = page[page.length - 1].id;
    }
    return [...byVariant.values()];
  }

  private async processBatch(
    batch: readonly LinkedExternalRef[],
    ctx: SyncContext,
    now: () => Date,
  ): Promise<void> {
    const byBarcode = new Map<string, LinkedExternalRef>();
    for (const ref of batch) {
      const barcode = ref.externalId.trim();
      if (!barcode || barcode.length > 100 || byBarcode.has(barcode)) {
        ctx.stats.skipped += 1;
        continue;
      }
      byBarcode.set(barcode, ref);
    }
    const barcodes = [...byBarcode.keys()];
    if (barcodes.length === 0) return;

    await ctx.takeRate();
    const res = await this.adapter.listBuybox(ctx.credentials, barcodes);
    ctx.stats.skipped += res.invalid;

    const returnedBarcodes = new Set(res.items.map((item) => item.barcode));
    ctx.stats.skipped += barcodes.length - returnedBarcodes.size;

    if (res.items.length === 0) return;

    const checkedAt = now();
    const upsertItems = res.items.flatMap((item) => {
      const ref = byBarcode.get(item.barcode);
      if (!ref) return [];
      return [
        {
          variantId: ref.localId,
          barcode: item.barcode,
          buyboxOrder: item.buyboxOrder,
          buyboxPrice: item.buyboxPrice,
          secondPrice: item.secondPrice,
          thirdPrice: item.thirdPrice,
          hasMultipleSeller: item.hasMultipleSeller,
          checkedAt,
        },
      ];
    });

    if (upsertItems.length > 0) {
      const outcome = await this.buybox.upsertMany(
        {
          companyId: ctx.companyId,
          channelAccountId: ctx.channelAccountId,
          channel: ctx.channel,
        },
        upsertItems,
      );
      ctx.stats.processed += upsertItems.length;
      ctx.stats.created += outcome.created;
      ctx.stats.updated += outcome.updated;
      ctx.stats.unchanged += outcome.unchanged;
    }
  }
}
