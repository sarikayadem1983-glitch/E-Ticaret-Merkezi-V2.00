import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService, MANAGE } from '../channels/channels.service.js';
import {
  CLAIM_REF,
  CLAIM_REJECT_REASONS,
  type ClaimRejectReason,
  MAX_CLAIM_ITEMS,
  type TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { CLAIM_MAX_DAYS } from './trendyol-claims.sync.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const DAY_MS = 86_400_000;
/** Trendyol's maximum range per claim query. */
const WINDOW_DAYS = 14;
const PAGE = 50;
/** Pages per window for the waiting list (live reads). */
const MAX_LIST_PAGES = 3;
/** Waiting list reads: 3 per account per minute (each read is up to 15 live calls). */
export const LIST_LIMIT = { limit: 3, windowMs: 60_000 };
/** Claim writes: 20 per user per minute, the same claim once per minute. */
export const WRITE_LIMIT = { limit: 20, windowMs: 60_000 };
export const SAME_CLAIM_LIMIT = { limit: 1, windowMs: 60_000 };
export const WAITING = 'WaitingInAction';

const invalid = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'VALIDATION_ERROR',
    message: 'Geçersiz istek',
    errors: [{ field, message }],
  });

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

function claimItemIds(raw: unknown): string[] {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > MAX_CLAIM_ITEMS ||
    !raw.every((i) => typeof i === 'string' && CLAIM_REF.test(i)) ||
    new Set(raw).size !== raw.length
  ) {
    throw invalid('claimItemIds', `1–${MAX_CLAIM_ITEMS} benzersiz iade kalemi`);
  }
  return raw as string[];
}

/** Exported for tests. */
export function parseApproveBody(raw: unknown): { claimItemIds: string[] } {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Object.keys(r).length !== 1) {
    throw invalid('claimItemIds', 'Yalnızca claimItemIds');
  }
  return { claimItemIds: claimItemIds(r.claimItemIds) };
}

/** Exported for tests. */
export function parseRejectBody(raw: unknown): {
  claimItemIds: string[];
  reasonId: ClaimRejectReason;
  description: string;
} {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Object.keys(r).length !== 3) {
    throw invalid('body', 'claimItemIds, reasonId, description');
  }
  const ids = claimItemIds(r.claimItemIds);
  if (!CLAIM_REJECT_REASONS.includes(r.reasonId as ClaimRejectReason)) {
    throw invalid(
      'reasonId',
      '451 (analize gönderilecek) veya 1651 (iade paketi ulaşmadı)',
    );
  }
  const d = typeof r.description === 'string' ? r.description.trim() : '';
  if (d.length === 0 || d.length > 500) {
    throw invalid('description', '1–500 karakter açıklama');
  }
  return {
    claimItemIds: ids,
    reasonId: r.reasonId as ClaimRejectReason,
    description: d,
  };
}

/**
 * INT-TY-03c-2: Trendyol return claims waiting for the seller.
 * - GET lists WaitingInAction claim items (live read, not stored).
 * - POST approve / reject WRITE to Trendyol (manual, one claim per request).
 *   Reject supports only reasons without attachments (451, 1651).
 * Needs integration management + orders:write on the company. Refused while
 * SYNC_LIVE_CALLS is off; every request takes from the account's rate bucket.
 * Accepted items restock locally through the claims pull (INT-TY-03b), not here.
 * Marketplace error texts are never returned.
 */
@Controller('companies/:companyId/channel-accounts/:accountId/trendyol/claims')
export class TrendyolClaimsController {
  private readonly log = new Logger(TrendyolClaimsController.name);

  constructor(
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  @Get('waiting')
  @RequirePermissions(MANAGE)
  async waiting(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Query('days') rawDays?: string,
  ) {
    const days = rawDays === undefined ? 30 : Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > CLAIM_MAX_DAYS) {
      throw invalid('days', `1–${CLAIM_MAX_DAYS} arası tam sayı`);
    }
    const credentials = await this.prepare(user, companyId, accountId);
    await this.hits.hit(`claims-waiting:${accountId}`, LIST_LIMIT);
    const now = Date.now();
    const from = now - days * DAY_MS;
    const items: {
      claimId: string;
      claimItemId: string;
      orderNumber: string;
      orderLineId: string;
    }[] = [];
    let truncated = false;
    for (let end = now; end > from; end -= WINDOW_DAYS * DAY_MS) {
      const start = Math.max(end - WINDOW_DAYS * DAY_MS, from);
      let page = 0;
      let totalPages = 1;
      while (page < totalPages) {
        if (page >= MAX_LIST_PAGES) {
          truncated = true;
          break;
        }
        await this.take(accountId);
        const res = await this.call(() =>
          this.adapter.listClaims(
            credentials,
            new Date(start),
            new Date(end),
            page,
            PAGE,
          ),
        );
        totalPages = res.totalPages;
        for (const i of res.items) {
          if (i.status !== WAITING) continue;
          items.push({
            claimId: i.claimId,
            claimItemId: i.claimItemId,
            orderNumber: i.orderNumber,
            orderLineId: i.orderLineId,
          });
        }
        page += 1;
      }
    }
    return { data: items, meta: { days, truncated } };
  }

  @Post(':claimId/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Param('claimId') claimId: string,
    @Body() body: unknown,
  ) {
    if (!CLAIM_REF.test(claimId)) throw invalid('claimId', 'Geçersiz iade');
    const req = parseApproveBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimId);
    await this.call(() =>
      this.adapter.approveClaimItems(credentials, claimId, req.claimItemIds),
    );
    await this.record(accountId, claimId, { approved: req.claimItemIds });
    return { data: { claimId, approved: req.claimItemIds.length } };
  }

  @Post(':claimId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Param('claimId') claimId: string,
    @Body() body: unknown,
  ) {
    if (!CLAIM_REF.test(claimId)) throw invalid('claimId', 'Geçersiz iade');
    const req = parseRejectBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimId);
    await this.call(() =>
      this.adapter.rejectClaimItems(
        credentials,
        claimId,
        req.claimItemIds,
        req.reasonId,
        req.description,
      ),
    );
    await this.record(accountId, claimId, {
      rejected: req.claimItemIds,
      reasonId: req.reasonId,
    });
    return { data: { claimId, rejected: req.claimItemIds.length } };
  }

  /** Access, Trendyol account of this company, live flag, then credentials. */
  private async prepare(user: AuthUser, companyId: string, accountId: string) {
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    const account = await this.channels.get(user, companyId, accountId);
    if (account.data.channel !== 'trendyol') {
      throw refused('CHANNEL_NOT_SUPPORTED', 'Hesap bir Trendyol hesabı değil');
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    return this.channels.credentialsFor(companyId, accountId);
  }

  private async writeGate(user: AuthUser, accountId: string, claimId: string) {
    await this.hits.hit(`claims-write:${user.sub}`, WRITE_LIMIT);
    // No double send of the same claim on a double click.
    await this.take(accountId);
    // After the budget: a 429 does not lock the claim. No double send on a double click.
    await this.hits.hit(
      `claims-write:${accountId}:${claimId}`,
      SAME_CLAIM_LIMIT,
    );
  }

  /** Audit after a live write; its failure must not turn the write into an error. */
  private async record(
    accountId: string,
    claimId: string,
    after: Record<string, unknown>,
  ) {
    await this.audit
      .record({
        action: 'UPDATE',
        module: 'trendyol',
        entityType: 'TrendyolClaim',
        entityId: null,
        after: { accountId, claimId, ...after },
      })
      .catch(() => this.log.error(`claim audit failed for claim ${claimId}`));
  }

  private async take(accountId: string) {
    const budget = await this.limiter
      .take('trendyol', accountId)
      .catch(() => ({ ok: false as const, retryAfterMs: 0 }));
    if (!budget.ok) {
      throw new HttpException(
        { code: 'CHANNEL_RATE_LIMITED', message: 'Pazaryeri limiti doldu' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.code === 'CHANNEL_TIMEOUT') {
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'Trendyol yanıt vermedi; sonuç belirsiz, listeyi yenileyin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'Trendyol isteği kabul etmedi' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
