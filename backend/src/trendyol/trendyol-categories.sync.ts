import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ChannelMappingService } from '../catalog/channel-mapping.service.js';
import type { TrendyolAdapter } from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

export const TRENDYOL_CATEGORIES_PULL = 'trendyol.categories.pull';
export const TRENDYOL_ATTRIBUTES_PULL = 'trendyol.attributes.pull';

export type AttributesPayload = {
  externalId: string;
};

export function parseAttributesPayload(raw: unknown): AttributesPayload {
  const id = (raw as { externalId?: unknown } | null)?.externalId;
  if (typeof id !== 'string' || !/^\d{1,12}$/.test(id)) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { externalId: id };
}

/** INT-TY-01b-2: reads Trendyol's category tree and attributes (read-only). */
@Injectable()
export class TrendyolCategoriesSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly mapping: ChannelMappingService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<Record<string, never>>(
      TRENDYOL_CATEGORIES_PULL,
      (_, ctx) => this.tree(ctx),
      { parse: () => ({}), usesLiveApi: true },
    );
    this.sync.registerKind<AttributesPayload>(
      TRENDYOL_ATTRIBUTES_PULL,
      (payload, ctx) => this.attributes(ctx, payload.externalId),
      { parse: parseAttributesPayload, usesLiveApi: true },
    );
  }

  private assertUsable(ctx: SyncContext): void {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
  }

  async tree(ctx: SyncContext): Promise<void> {
    this.assertUsable(ctx);
    await ctx.takeRate();
    const categories = await this.adapter.getCategoryTree(ctx.credentials);
    // An empty answer must never wipe the stored tree.
    if (categories.length === 0) {
      throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
    }
    await this.mapping.syncCategories('trendyol', categories);
    ctx.stats.processed += categories.length;
  }

  async attributes(ctx: SyncContext, externalId: string): Promise<void> {
    this.assertUsable(ctx);
    await ctx.takeRate();
    const attributes = await this.adapter.getCategoryAttributes(
      ctx.credentials,
      externalId,
    );
    for (const a of attributes) {
      await ctx.takeRate();
      a.values = await this.adapter.getAttributeValues(
        ctx.credentials,
        externalId,
        a.externalId,
      );
    }
    await this.mapping.syncAttributes('trendyol', externalId, attributes);
    ctx.stats.processed += attributes.length;
  }
}
