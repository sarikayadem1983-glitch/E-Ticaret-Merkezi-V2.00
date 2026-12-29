import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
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
  N11_CANCEL_REASONS,
  N11_CLAIM_ID,
  N11Adapter,
  type N11CancelReason,
  type N11Order,
} from '../channels/n11.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const N11_SEGMENT = /^[\w.-]{1,64}$/;

/** Manual n11 order actions: at most 20 per user per minute. */
export const N11_ACTION_USER_LIMIT = { limit: 20, windowMs: 60_000 };
/** Same order + action (or order + cancel + item) once per minute to prevent double sends. */
export const N11_SAME_ACTION_LIMIT = { limit: 1, windowMs: 60_000 };

const APPROVE_STATUSES: readonly OrderStatus[] = ['created', 'picking'];
const CANCEL_STATUSES: readonly OrderStatus[] = [
  'created',
  'picking',
  'invoiced',
];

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

/** Exported for tests. No body or an empty JSON object, for approve. */
export function parseN11EmptyBody(raw: unknown): Record<string, never> {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw) || Object.keys(raw).length !== 0) {
    throw invalid('body', 'Boş gövde bekleniyor');
  }
  return {};
}

export interface N11CancelBody {
  itemId: string;
  quantity: number;
  reasonId: N11CancelReason;
}

/** Exported for tests. Strict partial/full line cancel payload. */
export function parseN11CancelBody(raw: unknown): N11CancelBody {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 3 ||
    !('itemId' in raw) ||
    !('quantity' in raw) ||
    !('reasonId' in raw)
  ) {
    throw invalid('body', 'Yalnızca itemId, quantity ve reasonId gönderilmelidir');
  }
  if (typeof raw.itemId !== 'string' || !UUID_RE.test(raw.itemId)) {
    throw invalid('itemId', 'Geçerli bir kalem kimliği (UUID)');
  }
  if (
    typeof raw.quantity !== 'number' ||
    !Number.isInteger(raw.quantity) ||
    raw.quantity < 1 ||
    raw.quantity > 10_000
  ) {
    throw invalid('quantity', '1–10000 arası tam sayı');
  }
  if (
    typeof raw.reasonId !== 'number' ||
    !Number.isInteger(raw.reasonId) ||
    !N11_CANCEL_REASONS.includes(raw.reasonId as N11CancelReason)
  ) {
    throw invalid(
      'reasonId',
      `Desteklenen iptal nedenleri: ${N11_CANCEL_REASONS.join(', ')}`,
    );
  }
  return {
    itemId: raw.itemId,
    quantity: raw.quantity,
    reasonId: raw.reasonId as N11CancelReason,
  };
}

/**
 * INT-N11-03b: manual n11 order operations (approve lines, read live cargo info,
 * cancel a Picking line). Every request reads the live package first. Local order
 * status and stock are not mutated here: the next orders pull reflects the
 * marketplace state. Marketplace error texts, credentials and customer data are
 * never returned or logged.
 */
@RequireModule('n11')
@Controller('orders')
export class N11OrderActionsController {
  private readonly log = new Logger(N11OrderActionsController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    private readonly adapter: N11Adapter,
  ) {}

  @Post(':id/n11/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    parseN11EmptyBody(body);
    const order = await this.orders.channelStatusTarget(user, id);
    const { accountId, orderNumber, packageId } = this.assertN11Order(order);
    const from = order.status as OrderStatus;
    if (!APPROVE_STATUSES.includes(from)) {
      throw refused(
        'CHANNEL_STATUS_NOT_ALLOWED',
        `Sipariş "${from}" durumundayken onaylanamaz`,
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`n11-order-action:${user.sub}`, N11_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const pkg = await this.fetchLivePackage(
      credentials,
      accountId,
      orderNumber,
      packageId,
    );
    const lineIds = [
      ...new Set(
        pkg.lines
          .filter((l) => l.status.trim().toLowerCase() === 'created')
          .map((l) => l.externalLineId),
      ),
    ];
    if (lineIds.length === 0) {
      throw refused(
        'N11_NOTHING_TO_APPROVE',
        'Onaylanabilecek Created durumunda kalem yok',
      );
    }
    await this.takeBudget(accountId);
    await this.hits.hit(
      `n11-order-action:${order.id}:approve`,
      N11_SAME_ACTION_LIMIT,
    );
    const auditMeta = {
      status: 'n11_approve',
      packageId,
      lineCount: lineIds.length,
    };
    const res = await this.writeLive(order, auditMeta, () =>
      this.adapter.approveLines(credentials, lineIds),
    );
    await this.auditWrite(order, {
      ...auditMeta,
      approved: res.approved.length,
      refused: res.refused.length,
      outcome: 'sent',
    });
    return {
      data: {
        approved: res.approved.length,
        refused: res.refused.length,
      },
    };
  }

  @Get(':id/n11/cargo')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('orders:read')
  async cargo(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string) {
    const order = await this.orders.cargoLabelTarget(user, id);
    const { accountId, orderNumber, packageId } = this.assertN11Order(order);
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`n11-order-action:${user.sub}`, N11_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const pkg = await this.fetchLivePackage(
      credentials,
      accountId,
      orderNumber,
      packageId,
    );
    return {
      data: {
        status: pkg.status || null,
        carrier: pkg.cargo.provider,
        campaignCode: pkg.campaignCode,
        trackingNumber: pkg.cargo.trackingNumber,
        trackingUrl: pkg.cargo.trackingUrl,
        shipBy: pkg.shipBy ? pkg.shipBy.toISOString() : null,
      },
    };
  }

  @Post(':id/n11/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseN11CancelBody(body);
    const order = await this.orders.channelStatusTarget(user, id);
    const { accountId, orderNumber, packageId } = this.assertN11Order(order);
    const from = order.status as OrderStatus;
    if (!CANCEL_STATUSES.includes(from)) {
      throw refused(
        'CHANNEL_STATUS_NOT_ALLOWED',
        `Sipariş "${from}" durumundayken iptal edilemez`,
      );
    }
    const localItem = order.items.find((i) => i.id === req.itemId);
    if (!localItem) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sipariş kalemi bulunamadı',
      });
    }
    if (!localItem.externalLineId || !N11_CLAIM_ID.test(localItem.externalLineId)) {
      throw refused(
        'N11_LINE_NOT_CANCELLABLE',
        'Bu kalemin n11 satır numarası yok',
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`n11-order-action:${user.sub}`, N11_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const pkg = await this.fetchLivePackage(
      credentials,
      accountId,
      orderNumber,
      packageId,
    );
    const liveLine = pkg.lines.find(
      (l) => l.externalLineId === localItem.externalLineId,
    );
    if (!liveLine || liveLine.status.trim().toLowerCase() !== 'picking') {
      throw refused(
        'N11_LINE_NOT_CANCELLABLE',
        'Yalnızca Picking durumundaki kalem iptal edilebilir',
      );
    }
    if (req.quantity > liveLine.quantity) {
      throw refused(
        'N11_CANCEL_QUANTITY',
        'İptal adedi kalemin mevcut adedini aşamaz',
      );
    }
    await this.takeBudget(accountId);
    await this.hits.hit(
      `n11-order-action:${order.id}:cancel:${req.itemId}`,
      N11_SAME_ACTION_LIMIT,
    );
    const auditMeta = {
      status: 'n11_cancel',
      itemId: req.itemId,
      externalLineId: liveLine.externalLineId,
      quantity: req.quantity,
      reasonId: req.reasonId,
    };
    await this.writeLive(order, auditMeta, () =>
      this.adapter.cancelLine(credentials, {
        lineId: liveLine.externalLineId,
        quantity: req.quantity,
        reasonId: req.reasonId,
      }),
    );
    await this.auditWrite(order, { ...auditMeta, outcome: 'sent' });
    return { data: { itemId: req.itemId, quantity: req.quantity } };
  }

  private assertN11Order(order: {
    channel: string;
    channelAccountId: string | null;
    externalOrderNo: string | null;
  }): { accountId: string; orderNumber: string; packageId: string } {
    if (
      order.channel !== 'n11' ||
      !order.channelAccountId ||
      !order.externalOrderNo
    ) {
      throw refused(
        'CHANNEL_STATUS_NOT_SUPPORTED',
        'Bu sipariş bir n11 siparişi değil',
      );
    }
    const parts = order.externalOrderNo.split('/');
    if (
      parts.length !== 2 ||
      !N11_SEGMENT.test(parts[0]) ||
      !N11_SEGMENT.test(parts[1])
    ) {
      throw refused(
        'CHANNEL_STATUS_NOT_SUPPORTED',
        'Bu siparişin n11 paket numarası geçersiz',
      );
    }
    return {
      accountId: order.channelAccountId,
      orderNumber: parts[0],
      packageId: parts[1],
    };
  }

  private async fetchLivePackage(
    credentials: Readonly<Record<string, string>>,
    accountId: string,
    orderNumber: string,
    packageId: string,
  ): Promise<N11Order> {
    await this.takeBudget(accountId);
    const pkg = await this.readLive(() =>
      this.adapter.getPackage(credentials, { orderNumber, packageId }),
    );
    if (!pkg) {
      throw refused('N11_PACKAGE_NOT_FOUND', 'n11 sevkiyat paketi bulunamadı');
    }
    return pkg;
  }

  private async takeBudget(accountId: string): Promise<void> {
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
        { code: e.code, message: 'n11 bilgisi alınamadı' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  private async writeLive<T>(
    order: { id: string; status: string },
    auditMeta: { status: string; [key: string]: unknown },
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SyncError)) throw e;
      if (e.kind === 'transient') {
        await this.auditWrite(order, { ...auditMeta, outcome: 'unknown' });
        throw new HttpException(
          {
            code: 'CHANNEL_RESULT_UNKNOWN',
            message:
              'n11 net yanıt vermedi; sonuç belirsiz, siparişleri yeniden çekin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'n11 işlemi kabul etmedi' },
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /** Audit after a live write; its failure must not turn a sent write into an error. */
  private async auditWrite(
    order: { id: string; status: string },
    sent: { status: string; outcome: 'sent' | 'unknown'; [key: string]: unknown },
  ): Promise<void> {
    await this.orders
      .recordChannelStatusWrite(order, sent)
      .catch(() =>
        this.log.error(`n11 order action audit failed for order ${order.id}`),
      );
  }
}
