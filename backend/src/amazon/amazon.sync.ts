import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { SyncService } from '../sync/sync.service.js';
import { SyncError } from '../sync/sync-errors.js';
import type { SyncContext } from '../sync/sync.types.js';

export const AMAZON_LISTINGS_PULL = 'amazon.listings.pull';
const PAGE_SIZE = 20;
const MAX_PAGES = 2000;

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
 * INT-AMZ-01: reads the seller's Amazon listings (read-only) and links each
 * seller SKU to the local variant with the same SKU (case-insensitive, unique
 * match only). Nothing is created or changed on Amazon.
 */
@Injectable()
export class AmazonSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly adapter: AmazonAdapter,
  ) {}

  onModuleInit() {
    this.sync.registerKind(AMAZON_LISTINGS_PULL, (_, ctx) => this.run(ctx), {
      usesLiveApi: true,
      parse,
      attempts: 3,
    });
  }

  async run(ctx: SyncContext) {
    if (ctx.channel !== 'amazon')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    let token: string | null = null;
    let total = 0;
    let valid = 0;
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      await ctx.takeRate();
      const res = await this.adapter.listings(ctx.credentials, {
        pageSize: PAGE_SIZE,
        pageToken: token,
      });
      total += res.count;
      valid += res.items.length;
      ctx.stats.skipped += res.count - res.items.length;
      if (res.items.length) {
        const variants = await this.products.matchVariantsForChannel(
          ctx.companyId,
          [],
          res.items.map((i) => i.sku),
        );
        const matches = new Map<string, string | null>();
        for (const v of variants) {
          const key = v.sku.toLowerCase();
          matches.set(key, matches.has(key) ? null : v.id);
        }
        for (const item of res.items) {
          if (seen.has(item.sku)) continue;
          seen.add(item.sku);
          const claim = await ctx.claim({
            entityType: 'variant',
            externalId: item.sku,
            externalUpdatedAt: null,
            payloadHash: createHash('sha256')
              .update(JSON.stringify([item.sku, item.asin]))
              .digest('hex'),
          });
          const local = matches.get(item.sku.toLowerCase());
          if (!local || (claim.localId && claim.localId !== local))
            ctx.stats.skipped++;
          else if (!claim.localId) await ctx.linkLocal(claim.refId, local);
        }
      }
      if (!res.nextToken) {
        // Rows seen but not one usable: the response shape is not what we expect.
        if (total && !valid)
          throw new SyncError('CHANNEL_BAD_RESPONSE', 'permanent');
        return;
      }
      token = res.nextToken;
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }
}
