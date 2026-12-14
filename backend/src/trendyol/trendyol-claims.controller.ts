import { RequireModule } from '../auth/decorators.js';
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
  type ClaimFile,
  type ClaimRejectReason,
  MAX_CLAIM_FILES,
  MAX_CLAIM_FILES_BYTES,
  needsClaimFile,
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

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const FILE_NAME = /^[\w. -]{1,100}$/;

/** The file type by its first bytes; the declared type and name are not trusted. */
export function sniffClaimFile(data: Buffer): ClaimFile['contentType'] | null {
  if (
    data.length >= 3 &&
    data[0] === 0xff &&
    data[1] === 0xd8 &&
    data[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    data.length >= 8 &&
    data
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (data.length >= 5 && data.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

const EXT: Record<ClaimFile['contentType'], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
};

function claimFiles(raw: unknown): ClaimFile[] {
  const bad = () =>
    invalid(
      'files',
      `1–${MAX_CLAIM_FILES} JPEG, PNG veya PDF dosyası, toplam en çok 5 MB`,
    );
  if (!Array.isArray(raw) || raw.length > MAX_CLAIM_FILES) throw bad();
  let total = 0;
  return raw.map((f: unknown, i) => {
    const o = f as Record<string, unknown> | null;
    if (
      !o ||
      typeof o !== 'object' ||
      Object.keys(o).length !== 2 ||
      typeof o.name !== 'string' ||
      typeof o.data !== 'string' ||
      o.data.length === 0 ||
      o.data.length % 4 !== 0 ||
      !BASE64.test(o.data)
    ) {
      throw bad();
    }
    const data = Buffer.from(o.data, 'base64');
    total += data.length;
    const type = sniffClaimFile(data);
    if (!type || total > MAX_CLAIM_FILES_BYTES) throw bad();
    // Only a safe base name is kept; the extension follows the real type.
    const base = (o.name.split(/[\\/]/).pop() ?? '')
      .replace(/\.[^.]*$/, '')
      .replace(/[^\w -]/g, '_')
      .slice(0, 60);
    const name = `${base.trim() || `ek-${i + 1}`}${EXT[type]}`;
    if (!FILE_NAME.test(name)) throw bad();
    return { name, contentType: type, data };
  });
}

/** Exported for tests. */
export function parseRejectBody(raw: unknown): {
  claimItemIds: string[];
  reasonId: ClaimRejectReason;
  description: string;
  files: ClaimFile[];
} {
  const r = raw as Record<string, unknown> | null;
  const keys = r && typeof r === 'object' ? Object.keys(r) : [];
  const allowed = ['claimItemIds', 'reasonId', 'description', 'files'];
  if (
    !r ||
    typeof r !== 'object' ||
    keys.length < 3 ||
    !keys.every((k) => allowed.includes(k)) ||
    !['claimItemIds', 'reasonId', 'description'].every((k) => keys.includes(k))
  ) {
    throw invalid('body', 'claimItemIds, reasonId, description, files');
  }
  const ids = claimItemIds(r.claimItemIds);
  if (!CLAIM_REJECT_REASONS.includes(r.reasonId as ClaimRejectReason)) {
    throw invalid(
      'reasonId',
      `Desteklenen nedenler: ${CLAIM_REJECT_REASONS.join(', ')}`,
    );
  }
  const reasonId = r.reasonId as ClaimRejectReason;
  const d = typeof r.description === 'string' ? r.description.trim() : '';
  if (d.length === 0 || d.length > 500) {
    throw invalid('description', '1–500 karakter açıklama');
  }
  const files = r.files === undefined ? [] : claimFiles(r.files);
  if (needsClaimFile(reasonId) ? files.length === 0 : files.length > 0) {
    throw invalid(
      'files',
      needsClaimFile(reasonId)
        ? 'Bu neden için en az bir dosya gerekli'
        : 'Bu neden için dosya gönderilmez',
    );
  }
  return { claimItemIds: ids, reasonId, description: d, files };
}

/**
 * INT-TY-03c-2: Trendyol return claims waiting for the seller.
 * - GET lists WaitingInAction claim items (live read, not stored).
 * - POST approve / reject WRITE to Trendyol (manual, one claim per request).
 *   Reject: 451/1651 without attachments; other reasons need 1–3 files
 *   (JPEG/PNG/PDF by first bytes, 5 MB together; base64 in the JSON body).
 * Needs integration management + orders:write on the company. Refused while
 * SYNC_LIVE_CALLS is off; every request takes from the account's rate bucket.
 * Accepted items restock locally through the claims pull (INT-TY-03b), not here.
 * Marketplace error texts are never returned.
 */
@RequireModule('trendyol')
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
        req.files,
      ),
    );
    // File contents are never audited: only count and total size.
    await this.record(accountId, claimId, {
      rejected: req.claimItemIds,
      reasonId: req.reasonId,
      ...(req.files.length > 0
        ? {
            files: req.files.length,
            fileBytes: req.files.reduce((n, f) => n + f.data.length, 0),
          }
        : {}),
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
