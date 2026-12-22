import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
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

    let afterId: string | null = null;
    let seenCount = 0;

    for (;;) {
      const remaining = MAX_BUYBOX_VARIANTS - seenCount;
      if (remaining <= 0) {
        const extra = await this.refs.linkedPage(
          ctx.channelAccountId,
          'variant',
          afterId,
          1,
        );
        if (extra.length > 0) {
          throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
        }
        break;
      }

      const take = Math.min(REF_PAGE_SIZE, remaining);
      const page = await this.refs.linkedPage(
        ctx.channelAccountId,
        'variant',
        afterId,
        take,
      );
      if (page.length === 0) break;

      const overflow = page.length > remaining;
      const toProcess = overflow ? page.slice(0, remaining) : page;

      for (let i = 0; i < toProcess.length; i += BUYBOX_BATCH_MAX) {
        const batch = toProcess.slice(i, i + BUYBOX_BATCH_MAX);
        await this.processBatch(batch, ctx, now);
      }

      seenCount += toProcess.length;
      afterId = toProcess[toProcess.length - 1].id;

      if (overflow) {
        throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
      }
    }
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
