import { RequireModule } from '../auth/decorators.js';
import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService } from '../channels/channels.service.js';
import {
  INVOICE_NO,
  PACKAGE_ID,
  UNSUPPLIED_REASONS,
  type TrendyolAdapter,
  type TrendyolPackageLineQty,
  type UnsuppliedReason,
} from '../channels/trendyol.adapter.js';
import { canTransition, type OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Manual status writes: at most 20 per user per minute (429 with Retry-After). */
export const STATUS_LIMIT = { limit: 20, windowMs: 60_000 };
/** The same status for the same order once per minute: no double send on a double click. */
export const SAME_STATUS_LIMIT = { limit: 1, windowMs: 60_000 };
/** Trendyol cancels (unsupplied) only before the invoice is notified. */
const UNSUPPLIED_FROM: readonly OrderStatus[] = ['created', 'picking'];

export type ChannelStatusTarget = 'picking' | 'invoiced' | 'unsupplied';

export type ChannelStatusBody =
  | { status: 'picking' }
  | { status: 'invoiced'; invoiceNumber: string }
  | { status: 'unsupplied'; reasonId: UnsuppliedReason };

const invalid = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'VALIDATION_ERROR',
    message: 'Geçersiz istek',
    errors: [{ field, message }],
  });

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

/** Exported for tests. Strict: unknown keys and wrong combinations are refused. */
export function parseChannelStatusBody(raw: unknown): ChannelStatusBody {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r)) {
    throw invalid('status', 'picking, invoiced veya unsupplied');
  }
  const keys = Object.keys(r);
  if (r.status === 'picking') {
    if (keys.length !== 1) throw invalid('status', 'Fazla alan');
    return { status: 'picking' };
  }
  if (r.status === 'invoiced') {
    if (
      keys.length !== 2 ||
      typeof r.invoiceNumber !== 'string' ||
      !INVOICE_NO.test(r.invoiceNumber)
    ) {
      throw invalid(
        'invoiceNumber',
        '16 karakterli fatura numarası (ör. ABC2026000000001)',
      );
    }
    return { status: 'invoiced', invoiceNumber: r.invoiceNumber };
  }
  if (r.status === 'unsupplied') {
    if (
      keys.length !== 2 ||
      typeof r.reasonId !== 'number' ||
      !UNSUPPLIED_REASONS.includes(r.reasonId as UnsuppliedReason)
    ) {
      throw invalid('reasonId', '500–506 arası Trendyol iptal nedeni');
    }
    return { status: 'unsupplied', reasonId: r.reasonId as UnsuppliedReason };
  }
  throw invalid('status', 'picking, invoiced veya unsupplied');
}

/**
 * INT-TY-03c: WRITES the package status of a Trendyol order to Trendyol
 * (manual, one order per request): `picking`, `invoiced` (with the invoice
 * number) or `unsupplied` (whole package, with a Trendyol reason). Needs
 * orders:write on the order's company. Refused while SYNC_LIVE_CALLS is off;
 * one live request from the account's shared rate bucket. The local status is
 * not changed: Trendyol's new status arrives with the next orders pull, which
 * also releases stock for an unsupplied package. Marketplace error texts are
 * never returned or stored.
 */
@RequireModule('trendyol')
@Controller('orders')
export class TrendyolPackageStatusController {
  private readonly log = new Logger(TrendyolPackageStatusController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  @Post(':id/channel-status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async send(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseChannelStatusBody(body);
    const order = await this.orders.channelStatusTarget(user, id);
    if (order.channel !== 'trendyol' || !order.channelAccountId) {
      throw refused(
        'CHANNEL_STATUS_NOT_SUPPORTED',
        'Bu sipariş bir Trendyol paketi değil',
      );
    }
    const packageId = order.externalOrderNo?.split('/')[1] ?? '';
    if (!PACKAGE_ID.test(packageId)) {
      throw refused(
        'CHANNEL_STATUS_NOT_SUPPORTED',
        'Siparişin Trendyol paket numarası yok',
      );
    }
    const from = order.status as OrderStatus;
    if (
      !canTransition(from, req.status) ||
      (req.status === 'unsupplied' && !UNSUPPLIED_FROM.includes(from))
    ) {
      throw refused(
        'CHANNEL_STATUS_NOT_ALLOWED',
        `Sipariş "${from}" durumundayken "${req.status}" gönderilemez`,
      );
    }
    const lines: TrendyolPackageLineQty[] = [];
    for (const item of order.items) {
      const ext = item.externalLineId;
      if (!ext || !PACKAGE_ID.test(ext)) {
        throw refused(
          'CHANNEL_STATUS_NOT_SUPPORTED',
          'Sipariş kaleminin Trendyol satır numarası yok',
        );
      }
      lines.push({ lineId: Number(ext), quantity: item.quantity });
    }
    if (lines.length === 0) {
      throw refused('CHANNEL_STATUS_NOT_SUPPORTED', 'Siparişte kalem yok');
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`channel-status:${user.sub}`, STATUS_LIMIT);
    // The local status lags until the next pull: block a repeat of the same write.
    await this.hits.hit(
      `channel-status:${order.id}:${req.status}`,
      SAME_STATUS_LIMIT,
    );
    // Resolve credentials before taking the shared account budget, so a
    // missing account or cipher (404/503) does not burn a token.
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      order.channelAccountId,
    );
    const budget = await this.limiter
      .take('trendyol', order.channelAccountId)
      .catch(() => ({ ok: false as const, retryAfterMs: 0 }));
    if (!budget.ok) {
      throw new HttpException(
        { code: 'CHANNEL_RATE_LIMITED', message: 'Pazaryeri limiti doldu' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      if (req.status === 'unsupplied') {
        await this.adapter.markUnsupplied(
          credentials,
          packageId,
          lines,
          req.reasonId,
        );
      } else if (req.status === 'invoiced') {
        await this.adapter.updatePackageStatus(credentials, packageId, {
          status: 'Invoiced',
          lines,
          invoiceNumber: req.invoiceNumber,
        });
      } else {
        await this.adapter.updatePackageStatus(credentials, packageId, {
          status: 'Picking',
          lines,
        });
      }
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.code === 'CHANNEL_TIMEOUT') {
        // The write may have reached Trendyol: do not suggest sending again.
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'Trendyol yanıt vermedi; sonuç belirsiz, siparişleri yeniden çekin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'Trendyol durumu kabul etmedi' },
        HttpStatus.BAD_GATEWAY,
      );
    }
    // Written to Trendyol: an audit failure must not turn this into an error
    // (the user would send again). The pull brings the new status.
    const { status: _s, ...details } = req as Record<string, unknown>;
    await this.orders
      .recordChannelStatusWrite(order, { status: req.status, ...details })
      .catch(() =>
        this.log.error(`channel status audit failed for order ${order.id}`),
      );
    return { data: { sent: req.status, localStatus: from } };
  }
}
