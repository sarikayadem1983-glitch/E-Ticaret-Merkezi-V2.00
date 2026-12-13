import { RequireModule } from '../auth/decorators.js';
import {
  Controller,
  Inject,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { ChannelsService } from '../channels/channels.service.js';
import {
  TRACKING_NO,
  type TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { OrdersService } from '../orders/orders.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';
import { TRENDYOL_ADAPTER } from './trendyol-products.sync.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Manual downloads: at most 20 per user per minute (429 with Retry-After). */
export const LABEL_LIMIT = { limit: 20, windowMs: 60_000 };

const refused = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

/**
 * SHP-02: downloads the Trendyol common cargo label of an order (read-only
 * towards Trendyol, getCommonLabel). Needs orders:read on the order's company.
 * The label is not stored; each download is one live request, refused while
 * SYNC_LIVE_CALLS is off and taken from the account's shared rate bucket.
 */
@RequireModule('trendyol')
@Controller('orders')
export class TrendyolLabelController {
  constructor(
    private readonly orders: OrdersService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    @Inject(TRENDYOL_ADAPTER) private readonly adapter: TrendyolAdapter,
  ) {}

  @Get(':id/cargo-label')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('orders:read')
  async label(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<StreamableFile> {
    const order = await this.orders.cargoLabelTarget(user, id);
    if (order.channel !== 'trendyol' || !order.channelAccountId) {
      throw refused(
        'CARGO_LABEL_NOT_SUPPORTED',
        'Bu sipariş için pazaryeri kargo etiketi yok',
      );
    }
    if (!order.trackingNo || !TRACKING_NO.test(order.trackingNo)) {
      throw refused(
        'CARGO_TRACKING_MISSING',
        'Siparişin kargo takip numarası henüz yok; siparişleri yeniden çekin',
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`cargo-label:${user.sub}`, LABEL_LIMIT);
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
    let label;
    try {
      label = await this.adapter.getCommonLabel(credentials, order.trackingNo);
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      // 404 from Trendyol: the label was never created there (createCommonLabel).
      if (e.code === 'CHANNEL_REJECTED_404') {
        throw refused(
          'CARGO_LABEL_NOT_FOUND',
          "Trendyol'da bu paket için etiket oluşturulmamış",
        );
      }
      throw new HttpException(
        { code: e.code, message: 'Pazaryeri etiketi alınamadı' },
        HttpStatus.BAD_GATEWAY,
      );
    }
    const pdf = label.format === 'PDF';
    return new StreamableFile(label.content, {
      type: pdf ? 'application/pdf' : 'text/plain; charset=utf-8',
      disposition: `attachment; filename="kargo-${order.trackingNo}.${pdf ? 'pdf' : 'zpl'}"`,
      length: label.content.length,
    });
  }
}
