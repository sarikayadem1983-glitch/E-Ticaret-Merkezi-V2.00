import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import { N11Adapter } from '../channels/n11.adapter.js';
import { SyncService } from '../sync/sync.service.js';
import { SyncError } from '../sync/sync-errors.js';
import type { SyncContext } from '../sync/sync.types.js';

export const N11_LISTINGS_PULL = 'n11.listings.pull';
const PAGE_SIZE = 100;
const MAX_PAGES = 1000;

function parse(raw: unknown) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length
  )
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  return {};
}

/**
 * INT-N11-01: reads the seller's n11 products and links each one to the local
 * variant whose SKU equals the n11 stock code (case-insensitive, unique match
 * only). Read-only towards n11; nothing is created on either side.
 */
@Injectable()
export class N11Sync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly adapter: N11Adapter,
  ) {}

  onModuleInit() {
    this.sync.registerKind(N11_LISTINGS_PULL, (_, ctx) => this.run(ctx), {
      usesLiveApi: true,
      parse,
      attempts: 3,
    });
  }

  async run(ctx: SyncContext) {
    if (ctx.channel !== 'n11')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    let valid = 0;
    let total = 0;
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const { items, count } = await this.adapter.page(ctx.credentials, {
        page,
        size: PAGE_SIZE,
      });
      if (!count) {
        // Rows seen but not one usable: the response shape is not what we expect.
        if (total && !valid)
          throw new SyncError('CHANNEL_BAD_RESPONSE', 'permanent');
        return;
      }
      total += count;
      valid += items.length;
      ctx.stats.skipped += count - items.length;
      if (!items.length) continue;
      const variants = await this.products.matchVariantsForChannel(
        ctx.companyId,
        [],
        items.map((r) => r.stockCode),
      );
      const matches = new Map<string, string | null>();
      for (const v of variants) {
        const key = v.sku.toLowerCase();
        matches.set(key, matches.has(key) ? null : v.id);
      }
      for (const item of items) {
        if (seen.has(item.n11Id)) continue;
        seen.add(item.n11Id);
        const claim = await ctx.claim({
          entityType: 'variant',
          externalId: item.n11Id,
          externalUpdatedAt: null,
          payloadHash: createHash('sha256')
            .update(JSON.stringify(item))
            .digest('hex'),
        });
        const local = matches.get(item.stockCode.toLowerCase());
        if (!local || (claim.localId && claim.localId !== local))
          ctx.stats.skipped++;
        else if (!claim.localId) await ctx.linkLocal(claim.refId, local);
      }
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }
}
