import { createHash } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import {
  HepsiburadaAdapter,
  type Source,
} from '../channels/hepsiburada.adapter.js';
import { SyncService } from '../sync/sync.service.js';
import { SyncError } from '../sync/sync-errors.js';
import type { SyncContext } from '../sync/sync.types.js';

export const kinds = {
  listings: 'hepsiburada.listings.pull',
  catalog: 'hepsiburada.catalog.match',
};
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
@Injectable()
export class HepsiburadaSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly adapter: HepsiburadaAdapter,
  ) {}
  onModuleInit() {
    for (const source of ['listings', 'catalog'] as const)
      this.sync.registerKind(kinds[source], (_, ctx) => this.run(ctx, source), {
        usesLiveApi: true,
        parse,
        attempts: 3,
      });
  }
  async run(ctx: SyncContext, source: Source) {
    if (ctx.channel !== 'hepsiburada')
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    if (!ctx.liveCallsAllowed)
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    const size = 100;
    let offset = 0;
    let valid = 0;
    const seen = new Set<string>();
    for (let page = 0; page < 1000; page++) {
      await ctx.takeRate();
      const { items: rows, count } = await this.adapter.page(
        ctx.credentials,
        source,
        { page, offset, size },
      );
      // Stop on an empty page: the server may cap pages below the asked size.
      if (!count) {
        // Rows but not one usable: the response shape is not what we expect.
        if (offset && !valid)
          throw new SyncError('CHANNEL_BAD_RESPONSE', 'permanent');
        return;
      }
      valid += rows.length;
      offset += count;
      ctx.stats.skipped += count - rows.length;
      if (!rows.length) continue;
      const variants = await this.products.matchVariantsForChannel(
        ctx.companyId,
        [],
        rows.map((r) => r.merchantSku),
      );
      const matches = new Map<string, string | null>();
      for (const v of variants) {
        const key = v.sku.toLowerCase();
        matches.set(key, matches.has(key) ? null : v.id);
      }
      for (const item of rows) {
        if (seen.has(item.hbSku)) continue;
        seen.add(item.hbSku);
        const claim = await ctx.claim({
          entityType: 'variant',
          externalId: item.hbSku,
          externalUpdatedAt: null,
          payloadHash: createHash('sha256')
            .update(JSON.stringify(item))
            .digest('hex'),
        });
        const local = matches.get(item.merchantSku.toLowerCase());
        if (!local || (claim.localId && claim.localId !== local))
          ctx.stats.skipped++;
        else if (!claim.localId) await ctx.linkLocal(claim.refId, local);
      }
    }
    throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
  }
}
