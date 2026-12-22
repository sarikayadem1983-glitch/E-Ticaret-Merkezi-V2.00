import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ChannelQuestionsService } from '../channel-questions/channel-questions.service.js';
import {
  QUESTION_PAGE_MAX,
  TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { MAX_DAYS as WINDOW_DAYS } from './trendyol-orders.sync.js';
import { MAX_PAGES, TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

export const TRENDYOL_QUESTIONS_PULL = 'trendyol.questions.pull';
/** Trendyol allows at most 14 days per Q&A query; the pull walks 14-day windows up to 60 days. */
export const QUESTION_MAX_DAYS = 60;
export const QUESTION_DEFAULT_DAYS = 30;

const PAGE = QUESTION_PAGE_MAX;
const DAY_MS = 86_400_000;
const MARGIN_MS = 60_000;

export function parseQuestionsPayload(raw: unknown): { days: number } {
  const r = raw as { days?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    Object.keys(r).length !== 1 ||
    typeof r.days !== 'number' ||
    !Number.isInteger(r.days) ||
    r.days < 1 ||
    r.days > QUESTION_MAX_DAYS
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { days: r.days };
}

/**
 * Reads Trendyol customer questions (read-only towards Trendyol) and upserts
 * them into `channel_questions` via ChannelQuestionsService. Answering questions
 * is a live write and is not done here.
 */
@Injectable()
export class TrendyolQuestionsSync implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly questions: ChannelQuestionsService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<{ days: number }>(
      TRENDYOL_QUESTIONS_PULL,
      (payload, ctx) => this.run(ctx, payload.days),
      { parse: parseQuestionsPayload, usesLiveApi: true, attempts: 3 },
    );
  }

  async run(ctx: SyncContext, days: number, now = new Date()): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
    // The docs do not say whether the range filters on the creation date. If it does,
    // a question answered later is only seen again when its creation date is in range,
    // so the window reaches back to the oldest one still waiting locally (capped).
    const waiting = await this.questions.oldestWaitingAt(ctx.channelAccountId);
    const from = Math.max(
      now.getTime() - QUESTION_MAX_DAYS * DAY_MS,
      Math.min(
        now.getTime() - days * DAY_MS,
        waiting ? waiting.getTime() - MARGIN_MS : Infinity,
      ),
    );
    for (let end = now.getTime(); end > from; end -= WINDOW_DAYS * DAY_MS) {
      const start = new Date(Math.max(from, end - WINDOW_DAYS * DAY_MS));
      let page = 0;
      let totalPages = 1;
      while (page < totalPages && page < MAX_PAGES) {
        await ctx.takeRate();
        const res = await this.adapter.listQuestions(
          ctx.credentials,
          start,
          new Date(end),
          page,
          PAGE,
        );
        totalPages = res.totalPages;
        ctx.stats.skipped += res.invalid;
        if (res.items.length > 0) {
          const outcome = await this.questions.upsertMany(
            {
              companyId: ctx.companyId,
              channelAccountId: ctx.channelAccountId,
              channel: ctx.channel,
            },
            res.items,
          );
          ctx.stats.processed += res.items.length;
          ctx.stats.created += outcome.created;
          ctx.stats.updated += outcome.updated;
          ctx.stats.unchanged += outcome.unchanged;
        }
        page += 1;
      }
      // Never report success while newer questions of this window were left unread.
      if (page < totalPages) {
        throw new SyncError('CHANNEL_PAGE_LIMIT', 'permanent');
      }
    }
  }
}
