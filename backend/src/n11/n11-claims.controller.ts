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
  N11_CLAIM_ID,
  N11_DENY_REASONS,
  N11Adapter,
  type N11Claim,
  type N11DenyReason,
} from '../channels/n11.adapter.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { parseN11EmptyBody } from './n11-order-actions.controller.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const MAX_LIST_PAGES = 5;

/** Waiting claims reads: 3 per account per minute (up to 5 live pages each). */
export const N11_CLAIMS_LIST_LIMIT = { limit: 3, windowMs: 60_000 };
/** Claim writes: 20 per user per minute, the same claim once per minute. */
export const N11_CLAIMS_WRITE_LIMIT = { limit: 20, windowMs: 60_000 };
export const N11_SAME_CLAIM_LIMIT = { limit: 1, windowMs: 60_000 };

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

/** Exported for tests. Strict: only `reasonId` and 1–500 char `note`. */
export function parseN11ClaimRejectBody(raw: unknown): {
  reasonId: N11DenyReason;
  note: string;
} {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 2 ||
    !('reasonId' in raw) ||
    !('note' in raw)
  ) {
    throw invalid('body', 'Yalnızca reasonId ve note gönderilmelidir');
  }
  if (
    typeof raw.reasonId !== 'number' ||
    !Number.isInteger(raw.reasonId) ||
    !N11_DENY_REASONS.includes(raw.reasonId as N11DenyReason)
  ) {
    throw invalid(
      'reasonId',
      `Desteklenen nedenler: ${N11_DENY_REASONS.join(', ')}`,
    );
  }
  const note = typeof raw.note === 'string' ? raw.note.trim() : '';
  if (note.length === 0 || note.length > 500) {
    throw invalid('note', '1–500 karakter açıklama');
  }
  return { reasonId: raw.reasonId as N11DenyReason, note };
}

/**
 * INT-N11-03c: n11 return claims waiting for seller action.
 * - GET waiting lists REQUESTED claims (live read, at most 5 pages).
 * - POST approve / reject WRITE to n11 (manual, one claim per request).
 * Needs channels:manage + orders:write on the company. Refused while
 * SYNC_LIVE_CALLS is off; every live request takes from the account's bucket.
 * Local stock is not modified automatically here. Marketplace error texts and
 * merchant reject notes are never audited or leaked.
 */
@RequireModule('n11')
@Controller('companies/:companyId/channel-accounts/:accountId/n11/claims')
export class N11ClaimsController {
  private readonly log = new Logger(N11ClaimsController.name);

  constructor(
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    private readonly adapter: N11Adapter,
  ) {}

  @Get('waiting')
  @RequirePermissions(MANAGE)
  async waiting(
    @CurrentUser() user: AuthUser,
    @Param('companyId', uuid) companyId: string,
    @Param('accountId', uuid) accountId: string,
  ) {
    const credentials = await this.prepare(user, companyId, accountId);
    await this.hits.hit(`n11-claims-waiting:${accountId}`, N11_CLAIMS_LIST_LIMIT);
    const items: N11Claim[] = [];
    const seen = new Set<string>();
    let truncated = false;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      await this.take(accountId);
      const res = await this.readLive(() =>
        this.adapter.listWaitingClaims(credentials, { page }),
      );
      for (const item of res.items) {
        if (seen.has(item.claimId)) continue;
        seen.add(item.claimId);
        items.push(item);
      }
      if (res.pageCount > MAX_LIST_PAGES) {
        truncated = true;
      }
      if (res.count === 0 || page + 1 >= res.pageCount) {
        break;
      }
    }
    return { data: items, meta: { truncated } };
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
    if (!N11_CLAIM_ID.test(claimId)) {
      throw invalid('claimId', 'Geçersiz iade numarası');
    }
    parseN11EmptyBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimId);
    const auditMeta = { approved: true };
    await this.writeLive(accountId, claimId, auditMeta, () =>
      this.adapter.approveClaim(credentials, claimId),
    );
    await this.record(accountId, claimId, { ...auditMeta, outcome: 'sent' });
    return { data: { claimId, approved: true } };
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
    if (!N11_CLAIM_ID.test(claimId)) {
      throw invalid('claimId', 'Geçersiz iade numarası');
    }
    const req = parseN11ClaimRejectBody(body);
    const credentials = await this.prepare(user, companyId, accountId);
    await this.writeGate(user, accountId, claimId);
    // Reject note is intentionally omitted from audit records.
    const auditMeta = { rejected: true, reasonId: req.reasonId };
    await this.writeLive(accountId, claimId, auditMeta, () =>
      this.adapter.denyClaim(credentials, {
        claimId,
        reasonId: req.reasonId,
        note: req.note,
      }),
    );
    await this.record(accountId, claimId, { ...auditMeta, outcome: 'sent' });
    return { data: { claimId, rejected: true } };
  }

  /** Access, n11 account of this company, live flag, then credentials. */
  private async prepare(user: AuthUser, companyId: string, accountId: string) {
    await this.access.assertCompanyPermission(user, companyId, 'orders:write');
    const account = await this.channels.get(user, companyId, accountId);
    if (account.data.channel !== 'n11') {
      throw refused('CHANNEL_NOT_SUPPORTED', 'Hesap bir n11 hesabı değil');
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
    claimId: string,
  ) {
    await this.hits.hit(`n11-claims-write:${user.sub}`, N11_CLAIMS_WRITE_LIMIT);
    await this.take(accountId);
    // After the budget: a 429 does not lock the claim. No double send on double click.
    await this.hits.hit(
      `n11-claims-write:${accountId}:${claimId}`,
      N11_SAME_CLAIM_LIMIT,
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
        module: 'n11',
        entityType: 'N11Claim',
        entityId: null,
        after: { accountId, claimId, ...after },
      })
      .catch(() =>
        this.log.error(`n11 claim audit failed for claim ${claimId}`),
      );
  }

  private async take(accountId: string) {
    const budget = await this.limiter
      .take('n11', accountId)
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
        { code: e.code, message: 'n11 iade listesi alınamadı' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  private async writeLive<T>(
    accountId: string,
    claimId: string,
    auditMeta: Record<string, unknown>,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.kind === 'transient') {
        await this.record(accountId, claimId, {
          ...auditMeta,
          outcome: 'unknown',
        });
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'n11 net yanıt vermedi; sonuç belirsiz, listeyi yenileyin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'n11 iade işlemini kabul etmedi' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
