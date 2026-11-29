import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import {
  TrendyolAdapter,
  type TrendyolClaimItem,
} from '../channels/trendyol.adapter.js';
import { OrdersService } from '../orders/orders.service.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { MAX_PAGES, TRENDYOL_ADAPTER } from './trendyol-products.sync.js';
import { MAX_DAYS as WINDOW_DAYS } from './trendyol-orders.sync.js';

export const TRENDYOL_CLAIMS_PULL = 'trendyol.claims.pull';
/**
 * Trendyol filters claims by their CREATION date, and a claim is often accepted
 * days or weeks after it was opened. The pull therefore looks back up to 60 days
 * (default 30), in 14-day windows (Trendyol's maximum range per query).
 */
export const CLAIM_MAX_DAYS = 60;
export const CLAIM_DEFAULT_DAYS = 30;

export function parseClaimsPayload(raw: unknown): { days: number } {
  const r = raw as { days?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).length !== 1 ||
    typeof r.days !== 'number' ||
    !Number.isInteger(r.days) ||
    r.days < 1 ||
    r.days > CLAIM_MAX_DAYS
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { days: r.days };
}
const PAGE = 50;
const DAY_MS = 86_400_000;
/** Only an accepted claim item means the goods came back to the seller. */
const ACCEPTED = 'Accepted';

/** The ref stores the item once it is accepted; its hash never changes after that. */
export function claimItemHash(c: TrendyolClaimItem): string {
  return createHash('sha256')
    .update(JSON.stringify([c.claimId, c.orderNumber, c.orderLineId, c.status]))
    .digest('hex');
}

/**
 * INT-TY-03b: reads Trendyol return claims (read-only towards Trendyol). Each
 * accepted claim item is one returned unit: it is imported once (external ref
 * 'claim_item') and puts that unit back into the warehouse the line shipped
 * from. Approving or rejecting claims on Trendyol is not done here (live write).
 */
@Injectable()
export class TrendyolClaimsSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly orders: OrdersService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<{ days: number }>(
      TRENDYOL_CLAIMS_PULL,
      (payload, ctx) => this.run(ctx, payload.days),
      { parse: parseClaimsPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(ctx: SyncContext, days: number, now = new Date()): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
    const from = now.getTime() - days * DAY_MS;
    for (let end = now.getTime(); end > from; end -= WINDOW_DAYS * DAY_MS) {
      const start = new Date(Math.max(from, end - WINDOW_DAYS * DAY_MS));
      let page = 0;
      let totalPages = 1;
      while (page < totalPages && page < MAX_PAGES) {
        await ctx.takeRate();
        const res = await this.adapter.listClaims(
          ctx.credentials,
          start,
          new Date(end),
          page,
          PAGE,
        );
        totalPages = res.totalPages;
        ctx.stats.skipped += res.invalid;
        for (const item of res.items) await this.apply(item, ctx);
        page += 1;
      }
    }
  }

  private async apply(
    item: TrendyolClaimItem,
    ctx: SyncContext,
  ): Promise<void> {
    const s = ctx.stats;
    if (item.status !== ACCEPTED) {
      s.returnsPending = (s.returnsPending ?? 0) + 1;
      return;
    }
    let r;
    try {
      r = await this.orders.applyChannelReturn(
        {
          channelAccountId: ctx.channelAccountId,
          orderNumber: item.orderNumber,
          orderLineId: item.orderLineId,
        },
        {
          claim: (tx) =>
            ctx.claim(
              {
                entityType: 'claim_item',
                externalId: item.claimItemId,
                externalUpdatedAt: null,
                payloadHash: claimItemHash(item),
              },
              tx,
            ),
          link: (refId, localId, tx) => ctx.linkLocal(refId, localId, tx),
        },
      );
    } catch (error) {
      // More returned than shipped (or a concurrent change): this item only. The
      // transaction rolled back, so it stays unclaimed and is retried next run.
      if (
        error instanceof ConflictException &&
        (error.getResponse() as { code?: string }).code ===
          'STOCK_RETURN_EXCEEDS'
      ) {
        s.returnsRejected = (s.returnsRejected ?? 0) + 1;
        return;
      }
      throw error;
    }
    if (r === 'restocked') s.returnsRestocked = (s.returnsRestocked ?? 0) + 1;
    else if (r === 'not_stocked') {
      s.returnsNotStocked = (s.returnsNotStocked ?? 0) + 1;
    } else if (r === 'order_missing') {
      s.returnsOrderMissing = (s.returnsOrderMissing ?? 0) + 1;
    }
  }
}
