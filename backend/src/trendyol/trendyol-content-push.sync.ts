import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ProductsService } from '../catalog/products.service.js';
import {
  MAX_DESCRIPTION,
  MAX_TITLE,
  TrendyolAdapter,
  type TrendyolContentUpdate,
} from '../channels/trendyol.adapter.js';
import { ExternalRefsRepository } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import type { SyncContext } from '../sync/sync.types.js';
import { TRENDYOL_ADAPTER, UUID_RE } from './trendyol-products.sync.js';

export const TRENDYOL_CONTENT_PUSH = 'trendyol.content.push';
/** Products per push request. */
export const MAX_CONTENT_PRODUCTS = 20;
const BATCH_POLLS = 6;
const BATCH_POLL_MS = 5_000;

export interface ContentPushPayload {
  actorUserId: string;
  productIds: string[];
}

export function parseContentPushPayload(raw: unknown): ContentPushPayload {
  const r = raw as { actorUserId?: unknown; productIds?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Object.keys(r).length !== 2 ||
    typeof r.actorUserId !== 'string' ||
    !UUID_RE.test(r.actorUserId) ||
    !Array.isArray(r.productIds) ||
    r.productIds.length === 0 ||
    r.productIds.length > MAX_CONTENT_PRODUCTS ||
    !r.productIds.every((v) => typeof v === 'string' && UUID_RE.test(v)) ||
    new Set(r.productIds).size !== r.productIds.length
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { actorUserId: r.actorUserId, productIds: r.productIds as string[] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string | null) => (s ?? '').trim();

/**
 * INT-TY-01b: WRITES the local product name and description to the matching
 * approved Trendyol content (V2 content-bulk-update, partial update). Manual,
 * user-started. Per product:
 * - the first variant linked to a Trendyol barcode (INT-TY-01a) finds the
 *   content; a product without one, or without approved content, is skipped;
 * - only fields that differ from Trendyol are sent; an empty description is
 *   never sent (it would clear Trendyol's); when `titleSuffix` is set, the pushed
 *   title is `name + ' ' + titleSuffix` (removing the suffix pushes `name` back);
 *   a suffix that would exceed 100 characters is left out, a name above 100 is skipped (counted in `tooLong`).
 * Brand, category, attributes and images are not changed. Runs once (no
 * retry after the write); polling problems leave the outcome pending.
 */
@Injectable()
export class TrendyolContentPush implements OnModuleInit {
  constructor(
    private readonly sync: SyncService,
    private readonly products: ProductsService,
    private readonly refs: ExternalRefsRepository,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  onModuleInit(): void {
    this.sync.registerKind<ContentPushPayload>(
      TRENDYOL_CONTENT_PUSH,
      (payload, ctx) => this.run(ctx, payload.productIds),
      { parse: parseContentPushPayload, usesLiveApi: true, attempts: 1 },
    );
  }

  async run(ctx: SyncContext, productIds: string[]): Promise<void> {
    if (ctx.channel !== 'trendyol') {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (!ctx.liveCallsAllowed) {
      throw new SyncError('SYNC_LIVE_CALLS_DISABLED', 'permanent');
    }
    const stats = ctx.stats;
    const rows = await this.products.contentFor(ctx.companyId, productIds);
    const barcodes = await this.refs.externalIdsByLocal(
      ctx.channelAccountId,
      'variant',
      rows.flatMap((r) => r.variantIds),
    );
    const items: TrendyolContentUpdate[] = [];
    const seen = new Set<string>();
    // Unknown or deleted products.
    stats.processed += productIds.length - rows.length;
    stats.skipped += productIds.length - rows.length;
    for (const row of rows) {
      stats.processed += 1;
      const barcode = row.variantIds
        .map((v) => barcodes.get(v))
        .find((b) => b !== undefined);
      const baseTitle = norm(row.name);
      const suffix = norm(row.titleSuffix ?? null);
      const title =
        baseTitle === ''
          ? ''
          : // A suffix that does not fit is left out; the rest is still sent.
            suffix === '' ||
              Array.from(`${baseTitle} ${suffix}`).length > MAX_TITLE
            ? baseTitle
            : `${baseTitle} ${suffix}`;
      const description = norm(row.description);
      if (!barcode || title === '') {
        stats.skipped += 1;
        continue;
      }
      if (
        Array.from(title).length > MAX_TITLE ||
        Array.from(description).length > MAX_DESCRIPTION
      ) {
        stats.tooLong = (stats.tooLong ?? 0) + 1;
        stats.skipped += 1;
        continue;
      }
      await ctx.takeRate();
      const current = await this.adapter.findApprovedContent(
        ctx.credentials,
        barcode,
      );
      // Two local products on one Trendyol content: send it once.
      if (!current || seen.has(current.contentId)) {
        stats.skipped += 1;
        continue;
      }
      seen.add(current.contentId);
      const item: TrendyolContentUpdate = { contentId: current.contentId };
      if (title !== norm(current.title)) item.title = title;
      if (description !== '' && description !== norm(current.description)) {
        item.description = description;
      }
      if (item.title === undefined && item.description === undefined) {
        stats.skipped += 1;
        continue;
      }
      items.push(item);
    }
    if (items.length === 0) return;

    await ctx.takeRate();
    const batchId = await this.adapter.updateApprovedContent(
      ctx.credentials,
      items,
    );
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
