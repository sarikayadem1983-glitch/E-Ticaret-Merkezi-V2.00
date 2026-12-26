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
  RequireModule,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService } from '../channels/channels.service.js';
import {
  carrierCode,
  isTrendyolCarrierCode,
  TRENDYOL_CARRIER_CODES,
  type TrendyolCarrierCode,
} from '../channels/trendyol-carriers.js';
import {
  PACKAGE_ID,
  type TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Manual carrier writes: at most 20 per user per minute (429 with Retry-After). */
export const CARRIER_USER_LIMIT = { limit: 20, windowMs: 60_000 };
/** Trendyol allows changing the cargo provider of a package at most once per 5 minutes. */
export const CARRIER_ORDER_LIMIT = { limit: 1, windowMs: 5 * 60_000 };
/** How long a sent change counts as waiting for the orders pull. */
const PENDING_MS = 60 * 60_000;
/** Cargo provider can be changed on Trendyol only before invoicing/shipping. */
const ALLOWED_STATUSES: readonly OrderStatus[] = ['created', 'picking'];

export interface ChannelCarrierBody {
  carrier: TrendyolCarrierCode;
}

const invalid = (field: string, message: string) =>
  new UnprocessableEntityException({
    code: 'VALIDATION_ERROR',
    message: 'Geçersiz istek',
    errors: [{ field, message }],
  });

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

/** Exported for tests. Strict: unknown keys and invalid carrier codes are refused. */
export function parseChannelCarrierBody(raw: unknown): ChannelCarrierBody {
  const r = raw as Record<string, unknown> | null;
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    Object.keys(r).length !== 1 ||
    !isTrendyolCarrierCode(r.carrier)
  ) {
    throw invalid(
      'carrier',
      `Geçerli bir Trendyol kargo kodu (${TRENDYOL_CARRIER_CODES.join(', ')})`,
    );
  }
  return { carrier: r.carrier };
}

/**
 * WRITES the cargo provider of a single Trendyol order to Trendyol (manual,
 * confirmed by the user, never automatic). Needs orders:write on the order's
 * company. Refused while SYNC_LIVE_CALLS is off; one live request from the
 * account's shared rate bucket. Local cargoProvider and trackingNo are not
 * changed here: the new carrier and tracking number arrive with the next
 * orders pull. Marketplace error texts are never returned or stored.
 */
@RequireModule('trendyol')
@Controller('orders')
export class TrendyolCarrierController {
  private readonly log = new Logger(TrendyolCarrierController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  @Post(':id/channel-carrier')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async change(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseChannelCarrierBody(body);
    const order = await this.orders.channelCarrierTarget(user, id);
    if (order.channel !== 'trendyol' || !order.channelAccountId) {
      throw refused(
        'CHANNEL_CARRIER_NOT_SUPPORTED',
        'Bu sipariş bir Trendyol paketi değil',
      );
    }
    const packageId = order.externalOrderNo?.split('/')[1] ?? '';
    if (!PACKAGE_ID.test(packageId)) {
      throw refused(
        'CHANNEL_CARRIER_NOT_SUPPORTED',
        'Siparişin Trendyol paket numarası yok',
      );
    }
    const from = order.status as OrderStatus;
    if (!ALLOWED_STATUSES.includes(from)) {
      throw refused(
        'CHANNEL_CARRIER_NOT_ALLOWED',
        `Sipariş "${from}" durumundayken kargo firması değiştirilemez`,
      );
    }
    // The local carrier lags until the next pull. The keys hold the local cargo state, so they
    // stop matching as soon as a pull changes it.
    const pending = `channel-carrier-pending:${order.id}:${carrierCode(order.cargoProvider) ?? '-'}:${order.trackingNo ?? '-'}`;
    if (await this.hits.isMarked(`${pending}:${req.carrier}`)) {
      throw refused(
        'CHANNEL_CARRIER_PENDING',
        'Bu değişiklik zaten gönderildi; önce siparişleri yeniden çekin',
      );
    }
    // With a change on its way, going back to the local carrier is a real change.
    if (
      carrierCode(order.cargoProvider) === req.carrier &&
      !(await this.hits.isMarked(pending))
    ) {
      throw refused(
        'CHANNEL_CARRIER_SAME',
        'Siparişin kargo firması zaten bu firma',
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`channel-carrier:${user.sub}`, CARRIER_USER_LIMIT);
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
    // Trendyol enforces a 5-minute cooldown per package. Counted last, so a refusal
    // before the request leaves does not make the user wait.
    await this.hits.hit(`channel-carrier:${order.id}`, CARRIER_ORDER_LIMIT);
    const remember = async (outcome: 'sent' | 'unknown') => {
      // Neither may turn a write that has left into an error: the user would send again.
      const results = await Promise.allSettled([
        this.hits.mark(pending, PENDING_MS),
        this.hits.mark(`${pending}:${req.carrier}`, PENDING_MS),
        this.orders.recordChannelCarrierWrite(order, req.carrier, outcome),
      ]);
      if (results.some((r) => r.status === 'rejected')) {
        this.log.error(`channel carrier record failed for order ${order.id}`);
      }
    };
    try {
      await this.adapter.changeCargoProvider(
        credentials,
        packageId,
        req.carrier,
      );
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.kind === 'transient') {
        // Timeout, 5xx or an odd answer: the write may have reached Trendyol,
        // so do not call it refused and do not suggest sending again.
        await remember('unknown');
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'Trendyol net yanıt vermedi; sonuç belirsiz, siparişleri yeniden çekin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        {
          code: e.code,
          message: 'Trendyol kargo firması değişikliğini kabul etmedi',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    await remember('sent');
    return { data: { sent: req.carrier, localCarrier: order.cargoProvider } };
  }
}
