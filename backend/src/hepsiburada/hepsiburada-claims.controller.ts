import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  type AuthUser,
  CurrentUser,
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService, MANAGE } from '../channels/channels.service.js';
import {
  HB_CLAIM_FINALIZE,
  HB_CLAIM_NO,
  HB_CLAIM_REJECT_REASONS,
  type HbClaim,
  type HbClaimFinalize,
  type HbClaimRejectReason,
  HepsiburadaAdapter,
} from '../channels/hepsiburada.adapter.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const PAGE_SIZE = 100;
const MAX_LIST_PAGES = 5;

/** Waiting claims reads: 3 per account per minute (up to 5 live pages each). */
export const HB_CLAIMS_LIST_LIMIT = { limit: 3, windowMs: 60_000 };
/** Claim writes: 20 per user per minute, the same claim once per minute. */
export const HB_CLAIMS_WRITE_LIMIT = { limit: 20, windowMs: 60_000 };
export const HB_SAME_CLAIM_LIMIT = { limit: 1, windowMs: 60_000 };

const invalid = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'VALIDATION_ERROR',
    message: 'Geçersiz istek',
    errors: [{ field, message }],
  });

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}

/** Exported for tests. Strict: only `finalizedWith` ('Refund' or 'Change'). */
export function parseHbClaimAcceptBody(raw: unknown): {
  finalizedWith: HbClaimFinalize;
} {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 1 ||
    !('finalizedWith' in raw) ||
    typeof raw.finalizedWith !== 'string' ||
    !HB_CLAIM_FINALIZE.includes(raw.finalizedWith as HbClaimFinalize)
  ) {
    throw invalid('finalizedWith', 'Refund veya Change');
  }
  return { finalizedWith: raw.finalizedWith as HbClaimFinalize };
}

/** Exported for tests. Strict: only `reason` and 1–500 char `statement`. */
export function parseHbClaimRejectBody(raw: unknown): {
  reason: HbClaimRejectReason;
  statement: string;
} {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 2 ||
    !('reason' in raw) ||
    !('statement' in raw)
  ) {
    throw invalid('body', 'Yalnızca reason ve statement gönderilmelidir');
  }
  if (
    typeof raw.reason !== 'string' ||
    !HB_CLAIM_REJECT_REASONS.includes(raw.reason as HbClaimRejectReason)
  ) {
    throw invalid(
      'reason',
      `Desteklenen nedenler: ${HB_CLAIM_REJECT_REASONS.join(', ')}`,
    );
  }
  const statement =
    typeof raw.statement === 'string' ? raw.statement.trim() : '';
  if (statement.length === 0 || statement.length > 500) {
    throw invalid('statement', '1–500 karakter açıklama');
  }
  return { reason: raw.reason as HbClaimRejectReason, statement };
}

/**
 * INT-HB-03c: Hepsiburada return claims waiting for seller action.
 * - GET waiting lists AwaitingAction claims (live read, at most 5 pages).
 * - POST accept / reject WRITE to Hepsiburada (manual, one claim per request).
 * Needs channels:manage + orders:write on the company. Refused while
 * SYNC_LIVE_CALLS is off; every live request takes from the account's bucket.
 * Local stock is not modified automatically here. Marketplace error texts and
 * merchant reject statements are never audited or leaked.
 */
@RequireModule('hepsiburada')
@Controller(
  'companies/:companyId/channel-accounts/:accountId/hepsiburada/claims',
)
export class HepsiburadaClaimsController {
  private readonly log = new Logger(HepsiburadaClaimsController.name);

  constructor(
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    private readonly adapter: HepsiburadaAdapter,
  ) {}

  @Get('waiting')
  @RequirePermissions(MANAGE)
  async waiting(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    const credentials = await this.prepare(user, companyId, accountId);
    await this.hits.hit(`hb-claims-waiting:${accountId}`, HB_CLAIMS_LIST_LIMIT);
    const items: HbClaim[] = [];
    const seen = new Set<string>();
    let offset = 0;
    let truncated = false;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      await this.take(accountId);
      const res = await this.readLive(() =>
        this.adapter.listWaitingClaims(credentials, {
          offset,
          limit: PAGE_SIZE,
        }),
      );
      for (const item of res.items) {
        if (seen.has(item.claimNumber)) continue;
        seen.add(item.claimNumber);
        items.push(item);
      }
      if (res.count === 0 || res.count < PAGE_SIZE) {
        break;
      }
      offset += res.count;
      if (page === MAX_LIST_PAGES - 1) {
        truncated = true;
      }
    }
    return { data: items, meta: { truncated } };
  }

  @Post(':claimNumber/accept')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Param('claimNumber') claimNumber: string,
    @Body() body: unknown,
  ) {
    if (!HB_CLAIM_NO.test(claimNumber)) {
      throw invalid('claimNumber', 'Geçersiz iade numarası');
    }
    const req = parseHbClaimAcceptBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimNumber);
    const auditMeta = { accepted: true, finalizedWith: req.finalizedWith };
    await this.writeLive(accountId, claimNumber, auditMeta, () =>
      this.adapter.acceptClaim(credentials, claimNumber, req.finalizedWith),
    );
    await this.record(accountId, claimNumber, { ...auditMeta, outcome: 'sent' });
    return { data: { claimNumber, accepted: true } };
  }

  @Post(':claimNumber/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(MANAGE)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
    @Param('claimNumber') claimNumber: string,
    @Body() body: unknown,
  ) {
    if (!HB_CLAIM_NO.test(claimNumber)) {
      throw invalid('claimNumber', 'Geçersiz iade numarası');
    }
    const req = parseHbClaimRejectBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimNumber);
    // MerchantStatement is intentionally omitted from audit records.
    const auditMeta = { rejected: true, reason: req.reason };
    await this.writeLive(accountId, claimNumber, auditMeta, () =>
      this.adapter.rejectClaim(
        credentials,
        claimNumber,
        req.reason,
        req.statement,
      ),
    );
    await this.record(accountId, claimNumber, { ...auditMeta, outcome: 'sent' });
    return { data: { claimNumber, rejected: true } };
  }

  /** Access, Hepsiburada account of this company, live flag, then credentials. */
  private async prepare(user: AuthUser, companyId: string, accountId: string) {
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    const account = await this.channels.get(user, companyId, accountId);
    if (account.data.channel !== 'hepsiburada') {
      throw refused(
        'CHANNEL_NOT_SUPPORTED',
        'Hesap bir Hepsiburada hesabı değil',
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    return this.channels.credentialsFor(companyId, accountId);
  }

  private async writeGate(
    user: AuthUser,
    accountId: string,
    claimNumber: string,
  ) {
    await this.hits.hit(`hb-claims-write:${user.sub}`, HB_CLAIMS_WRITE_LIMIT);
    await this.take(accountId);
    // After the budget: a 429 does not lock the claim. No double send on double click.
    await this.hits.hit(
      `hb-claims-write:${accountId}:${claimNumber}`,
      HB_SAME_CLAIM_LIMIT,
    );
  }

  /** Audit after a live write; its failure must not turn the write into an error. */
  private async record(
    accountId: string,
    claimNumber: string,
    after: Record<string, unknown>,
  ) {
    await this.audit
      .record({
        action: 'UPDATE',
        module: 'hepsiburada',
        entityType: 'HepsiburadaClaim',
        entityId: null,
        after: { accountId, claimNumber, ...after },
      })
      .catch(() =>
        this.log.error(
          `hepsiburada claim audit failed for claim ${claimNumber}`,
        ),
      );
  }

  private async take(accountId: string) {
    const budget = await this.limiter
      .take('hepsiburada', accountId)
      .catch(() => ({ ok: false as const, retryAfterMs: 0 }));
    if (!budget.ok) {
      throw new HttpException(
        { code: 'CHANNEL_RATE_LIMITED', message: 'Pazaryeri limiti doldu' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async readLive<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      throw new HttpException(
        { code: e.code, message: 'Hepsiburada iade listesi alınamadı' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  private async writeLive<T>(
    accountId: string,
    claimNumber: string,
    auditMeta: Record<string, unknown>,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.kind === 'transient') {
        await this.record(accountId, claimNumber, {
          ...auditMeta,
          outcome: 'unknown',
        });
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'Hepsiburada net yanıt vermedi; sonuç belirsiz, listeyi yenileyin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'Hepsiburada iade işlemini kabul etmedi' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
