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
  StreamableFile,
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
  HB_CANCEL_REASONS,
  HB_ID,
  type HbCancelReason,
  type HbOrderDetail,
  type HbOrderLine,
  HepsiburadaAdapter,
} from '../channels/hepsiburada.adapter.js';
import type { OrderStatus } from '../orders/order-status.js';
import { OrdersService } from '../orders/orders.service.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { ChannelRateLimiter } from '../sync/channel-rate-limiter.js';
import { SyncError } from '../sync/sync-errors.js';
import { SyncService } from '../sync/sync.service.js';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Manual Hepsiburada order actions: at most 20 per user per minute. */
export const HB_ACTION_USER_LIMIT = { limit: 20, windowMs: 60_000 };
/** Same order + action (or order + cancel + item) once per minute to prevent double sends. */
export const HB_SAME_ACTION_LIMIT = { limit: 1, windowMs: 60_000 };

const PRE_SHIP_STATUSES: readonly OrderStatus[] = [
  'created',
  'picking',
  'unpacked',
  'invoiced',
];
const DELIVER_STATUSES: readonly OrderStatus[] = ['shipped', 'undelivered'];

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

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function isCancelledLine(status: string): boolean {
  return status.trim().toLowerCase().startsWith('cancel');
}

function uniquePackageNumbers(lines: readonly HbOrderLine[]): string[] {
  return [
    ...new Set(
      lines
        .map((l) => l.packageNumber)
        .filter((p): p is string => typeof p === 'string' && p.length > 0),
    ),
  ];
}

function requireSinglePackage(lines: readonly HbOrderLine[]): string {
  const pkgs = uniquePackageNumbers(lines);
  if (pkgs.length === 0) {
    throw refused('HB_NOT_PACKAGED', 'Sipariş henüz paketlenmemiş');
  }
  if (pkgs.length > 1) {
    throw refused(
      'HB_MULTIPLE_PACKAGES',
      'Sipariş birden fazla pakete bölünmüş',
    );
  }
  return pkgs[0];
}

export interface HbPackageBody {
  parcelQuantity?: number;
  deci?: number;
}

/** Exported for tests. Strict: unknown keys and out-of-range values are refused. */
export function parsePackageBody(raw: unknown): HbPackageBody {
  if (!isPlainObject(raw)) {
    throw invalid('body', 'Geçersiz paketleme gövdesi');
  }
  const allowed = new Set(['parcelQuantity', 'deci']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw invalid(key, 'Fazla alan');
  }
  const out: HbPackageBody = {};
  if (raw.parcelQuantity !== undefined) {
    if (
      typeof raw.parcelQuantity !== 'number' ||
      !Number.isInteger(raw.parcelQuantity) ||
      raw.parcelQuantity < 1 ||
      raw.parcelQuantity > 99
    ) {
      throw invalid('parcelQuantity', '1–99 arası tam sayı');
    }
    out.parcelQuantity = raw.parcelQuantity;
  }
  if (raw.deci !== undefined) {
    if (
      typeof raw.deci !== 'number' ||
      !Number.isFinite(raw.deci) ||
      raw.deci <= 0 ||
      raw.deci > 1000
    ) {
      throw invalid('deci', '0 ile 1000 arasında pozitif sayı');
    }
    out.deci = raw.deci;
  }
  return out;
}

/** Exported for tests. No body or an empty JSON object, for unpack and deliver. */
export function parseEmptyBody(raw: unknown): Record<string, never> {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw) || Object.keys(raw).length !== 0) {
    throw invalid('body', 'Boş gövde bekleniyor');
  }
  return {};
}

/** Exported for tests. Strict carrier code payload. */
export function parseCarrierBody(raw: unknown): { carrier: string } {
  if (!isPlainObject(raw) || Object.keys(raw).length !== 1 || !('carrier' in raw)) {
    throw invalid('carrier', 'Yalnızca carrier alanı gönderilmelidir');
  }
  const value = typeof raw.carrier === 'string' ? raw.carrier.trim() : '';
  if (!value || value.length > 64 || hasControl(value)) {
    throw invalid('carrier', 'Geçerli bir kargo firma kodu');
  }
  return { carrier: value };
}

export interface HbShipBody {
  trackingNumber: string;
  trackingUrl?: string;
}

/** Exported for tests. Strict own-carrier shipping payload. */
export function parseShipBody(raw: unknown): HbShipBody {
  if (!isPlainObject(raw)) {
    throw invalid('trackingNumber', 'Geçersiz kargo gönderim gövdesi');
  }
  const allowed = new Set(['trackingNumber', 'trackingUrl']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw invalid(key, 'Fazla alan');
  }
  const trackingNumber =
    typeof raw.trackingNumber === 'string' ? raw.trackingNumber.trim() : '';
  if (
    !trackingNumber ||
    trackingNumber.length > 64 ||
    hasControl(trackingNumber)
  ) {
    throw invalid('trackingNumber', '1–64 karakter takip numarası');
  }
  if (raw.trackingUrl === undefined) {
    return { trackingNumber };
  }
  const rawUrl =
    typeof raw.trackingUrl === 'string' ? raw.trackingUrl.trim() : '';
  if (!rawUrl || rawUrl.length > 500 || hasControl(rawUrl)) {
    throw invalid('trackingUrl', 'Geçerli bir https takip bağlantısı');
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw invalid('trackingUrl', 'Geçerli bir https takip bağlantısı');
  }
  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    throw invalid('trackingUrl', 'Yalnızca https bağlantısı kabul edilir');
  }
  return { trackingNumber, trackingUrl: parsedUrl.href };
}

export interface HbCancelBody {
  itemId: string;
  reasonId: HbCancelReason;
}

/** Exported for tests. Strict merchant line cancel payload. */
export function parseCancelBody(raw: unknown): HbCancelBody {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 2 ||
    !('itemId' in raw) ||
    !('reasonId' in raw)
  ) {
    throw invalid('body', 'Yalnızca itemId ve reasonId gönderilmelidir');
  }
  if (typeof raw.itemId !== 'string' || !UUID_RE.test(raw.itemId)) {
    throw invalid('itemId', 'Geçerli bir kalem kimliği (UUID)');
  }
  if (
    typeof raw.reasonId !== 'number' ||
    !Number.isInteger(raw.reasonId) ||
    !HB_CANCEL_REASONS.includes(raw.reasonId as HbCancelReason)
  ) {
    throw invalid(
      'reasonId',
      `Desteklenen iptal nedenleri: ${HB_CANCEL_REASONS.join(', ')}`,
    );
  }
  return { itemId: raw.itemId, reasonId: raw.reasonId as HbCancelReason };
}

/**
 * INT-HB-03b/c: manual Hepsiburada OMS order operations (package, unpack,
 * changeable carriers, change carrier, own-carrier ship/deliver, line cancel,
 * and PDF cargo label). Package numbers are never persisted locally; every
 * request reads the live order detail first. Local order status is not mutated
 * here: the next orders pull reflects the marketplace state. Marketplace error
 * texts, credentials and customer data are never returned or logged.
 */
@RequireModule('hepsiburada')
@Controller('orders')
export class HepsiburadaOrderActionsController {
  private readonly log = new Logger(HepsiburadaOrderActionsController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly channels: ChannelsService,
    private readonly sync: SyncService,
    private readonly limiter: ChannelRateLimiter,
    private readonly hits: RateLimiterService,
    private readonly adapter: HepsiburadaAdapter,
  ) {}

  @Post(':id/hepsiburada/package')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async createPackage(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parsePackageBody(body);
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      PRE_SHIP_STATUSES,
    );
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    if (active.length === 0) {
      throw refused('HB_NO_PACKABLE_LINES', 'Paketlenebilecek aktif kalem yok');
    }
    if (active.some((l) => l.packageNumber !== null)) {
      throw refused('HB_ALREADY_PACKAGED', 'Sipariş zaten paketlenmiş');
    }
    await this.takeBudget(order.channelAccountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:package`,
      HB_SAME_ACTION_LIMIT,
    );
    const created = await this.writeLive(
      order,
      { status: 'hb_package', ...req },
      () =>
        this.adapter.createPackage(credentials, {
          lineItemRequests: active.map((l) => ({
            id: l.externalLineId,
            quantity: l.quantity,
          })),
          ...req,
        }),
    );
    await this.auditWrite(order, {
      status: 'hb_package',
      packageNumber: created.packageNumber,
      ...req,
      outcome: 'sent',
    });
    return {
      data: {
        packageNumber: created.packageNumber,
        barcode: created.barcode,
      },
    };
  }

  @Post(':id/hepsiburada/unpack')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async unpack(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    parseEmptyBody(body);
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      PRE_SHIP_STATUSES,
    );
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    const packageNumber = requireSinglePackage(active);
    await this.takeBudget(order.channelAccountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:unpack`,
      HB_SAME_ACTION_LIMIT,
    );
    await this.writeLive(
      order,
      { status: 'hb_unpack', packageNumber },
      () => this.adapter.unpackPackage(credentials, packageNumber),
    );
    await this.auditWrite(order, {
      status: 'hb_unpack',
      packageNumber,
      outcome: 'sent',
    });
    return { data: { packageNumber } };
  }

  @Get(':id/hepsiburada/carriers')
  @RequirePermissions('orders:write')
  async carriers(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      PRE_SHIP_STATUSES,
    );
    const target = this.resolveCarrierTarget(detail);
    await this.takeBudget(order.channelAccountId);
    const carriers = await this.readLive(() =>
      target.packaged
        ? this.adapter.listChangeableCarriersForPackage(
            credentials,
            target.packageNumber,
          )
        : this.adapter.listChangeableCarriersForLine(
            credentials,
            target.lineId,
          ),
    );
    return { data: { packaged: target.packaged, carriers } };
  }

  @Post(':id/hepsiburada/carrier')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async changeCarrier(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseCarrierBody(body);
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      PRE_SHIP_STATUSES,
    );
    const target = this.resolveCarrierTarget(detail);
    await this.takeBudget(order.channelAccountId);
    const available = await this.readLive(() =>
      target.packaged
        ? this.adapter.listChangeableCarriersForPackage(
            credentials,
            target.packageNumber,
          )
        : this.adapter.listChangeableCarriersForLine(
            credentials,
            target.lineId,
          ),
    );
    if (!available.some((c) => c.code === req.carrier)) {
      throw refused(
        'HB_CARRIER_NOT_AVAILABLE',
        'Seçilen kargo firması bu sipariş için kullanılamıyor',
      );
    }
    await this.takeBudget(order.channelAccountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:carrier`,
      HB_SAME_ACTION_LIMIT,
    );
    const auditMeta = target.packaged
      ? {
          status: 'hb_carrier',
          carrier: req.carrier,
          packageNumber: target.packageNumber,
        }
      : {
          status: 'hb_carrier',
          carrier: req.carrier,
          externalLineId: target.lineId,
        };
    await this.writeLive(order, auditMeta, () =>
      target.packaged
        ? this.adapter.changePackageCarrier(
            credentials,
            target.packageNumber,
            req.carrier,
          )
        : this.adapter.changeLineCarrier(
            credentials,
            target.lineId,
            req.carrier,
          ),
    );
    await this.auditWrite(order, { ...auditMeta, outcome: 'sent' });
    return { data: { sent: req.carrier } };
  }

  @Post(':id/hepsiburada/ship')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async ship(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseShipBody(body);
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      PRE_SHIP_STATUSES,
    );
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    const packageNumber = requireSinglePackage(active);
    await this.takeBudget(order.channelAccountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:ship`,
      HB_SAME_ACTION_LIMIT,
    );
    const auditMeta = {
      status: 'hb_ship',
      packageNumber,
      trackingNumber: req.trackingNumber,
    };
    await this.writeLive(order, auditMeta, () =>
      this.adapter.markInTransit(credentials, packageNumber, {
        trackingNumber: req.trackingNumber,
        trackingUrl: req.trackingUrl,
        shippedDate: new Date(),
      }),
    );
    await this.auditWrite(order, { ...auditMeta, outcome: 'sent' });
    return { data: { packageNumber } };
  }

  @Post(':id/hepsiburada/deliver')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async deliver(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    parseEmptyBody(body);
    const { order, credentials, detail } = await this.loadOrderAndDetail(
      user,
      id,
      DELIVER_STATUSES,
    );
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    const packageNumber = requireSinglePackage(active);
    await this.takeBudget(order.channelAccountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:deliver`,
      HB_SAME_ACTION_LIMIT,
    );
    const auditMeta = { status: 'hb_deliver', packageNumber };
    await this.writeLive(order, auditMeta, () =>
      this.adapter.markDelivered(credentials, packageNumber, new Date()),
    );
    await this.auditWrite(order, { ...auditMeta, outcome: 'sent' });
    return { data: { packageNumber } };
  }

  @Post(':id/hepsiburada/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('orders:write')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    const req = parseCancelBody(body);
    const order = await this.orders.channelStatusTarget(user, id);
    const { accountId, externalOrderNo } = this.assertHbOrder(order);
    const from = order.status as OrderStatus;
    if (!PRE_SHIP_STATUSES.includes(from)) {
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
    if (!localItem.externalLineId || !HB_ID.test(localItem.externalLineId)) {
      throw refused(
        'HB_LINE_NOT_CANCELLABLE',
        'Bu kalemin Hepsiburada satır numarası yok',
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`hb-order-action:${user.sub}`, HB_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const detail = await this.fetchLiveDetail(
      credentials,
      accountId,
      externalOrderNo,
    );
    const liveLine = detail.lines.find(
      (l) => l.externalLineId === localItem.externalLineId,
    );
    if (
      !liveLine ||
      liveLine.packageNumber !== null ||
      isCancelledLine(liveLine.status)
    ) {
      throw refused(
        'HB_LINE_NOT_CANCELLABLE',
        'Bu kalem iptal edilemez (paketlenmiş, iptal edilmiş veya bulunamadı)',
      );
    }
    await this.takeBudget(accountId);
    await this.hits.hit(
      `hb-order-action:${order.id}:cancel:${req.itemId}`,
      HB_SAME_ACTION_LIMIT,
    );
    const auditMeta = {
      status: 'hb_cancel',
      itemId: req.itemId,
      externalLineId: liveLine.externalLineId,
      reasonId: req.reasonId,
    };
    await this.writeLive(order, auditMeta, () =>
      this.adapter.cancelLineByMerchant(
        credentials,
        liveLine.externalLineId,
        req.reasonId,
      ),
    );
    await this.auditWrite(order, { ...auditMeta, outcome: 'sent' });
    return { data: { itemId: req.itemId } };
  }

  @Get(':id/hepsiburada/label')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('orders:read')
  async label(
    @CurrentUser() user: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<StreamableFile> {
    const order = await this.orders.cargoLabelTarget(user, id);
    const { accountId, externalOrderNo } = this.assertHbOrder(
      order,
      'CARGO_LABEL_NOT_SUPPORTED',
    );
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`hb-order-action:${user.sub}`, HB_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const detail = await this.fetchLiveDetail(
      credentials,
      accountId,
      externalOrderNo,
    );
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    const packageNumber = requireSinglePackage(active);
    await this.takeBudget(accountId);
    const pdf = await this.readLive(() =>
      this.adapter.getPackageLabel(credentials, packageNumber),
    );
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="hb-${packageNumber}.pdf"`,
      length: pdf.length,
    });
  }

  private assertHbOrder(
    order: {
      channel: string;
      channelAccountId: string | null;
      externalOrderNo: string | null;
    },
    code = 'CHANNEL_STATUS_NOT_SUPPORTED',
  ): { accountId: string; externalOrderNo: string } {
    if (
      order.channel !== 'hepsiburada' ||
      !order.channelAccountId ||
      !order.externalOrderNo ||
      !HB_ID.test(order.externalOrderNo)
    ) {
      throw refused(code, 'Bu sipariş bir Hepsiburada siparişi değil');
    }
    return {
      accountId: order.channelAccountId,
      externalOrderNo: order.externalOrderNo,
    };
  }

  private async loadOrderAndDetail(
    user: AuthUser,
    id: string,
    allowedStatuses: readonly OrderStatus[],
  ) {
    const order = await this.orders.channelStatusTarget(user, id);
    const { accountId, externalOrderNo } = this.assertHbOrder(order);
    const from = order.status as OrderStatus;
    if (!allowedStatuses.includes(from)) {
      throw refused(
        'CHANNEL_STATUS_NOT_ALLOWED',
        `Sipariş "${from}" durumundayken bu işlem yapılamaz`,
      );
    }
    if (!this.sync.liveCallsAllowed) {
      throw refused(
        'SYNC_LIVE_CALLS_DISABLED',
        'Canlı pazaryeri çağrıları kapalı (SYNC_LIVE_CALLS)',
      );
    }
    await this.hits.hit(`hb-order-action:${user.sub}`, HB_ACTION_USER_LIMIT);
    const credentials = await this.channels.credentialsFor(
      order.companyId,
      accountId,
    );
    const detail = await this.fetchLiveDetail(
      credentials,
      accountId,
      externalOrderNo,
    );
    return {
      order: { ...order, channelAccountId: accountId, externalOrderNo },
      credentials,
      detail,
    };
  }

  private resolveCarrierTarget(
    detail: HbOrderDetail,
  ):
    | { packaged: true; packageNumber: string }
    | { packaged: false; lineId: string } {
    const active = detail.lines.filter((l) => !isCancelledLine(l.status));
    const pkgs = uniquePackageNumbers(active);
    if (pkgs.length > 1) {
      throw refused(
        'HB_MULTIPLE_PACKAGES',
        'Sipariş birden fazla pakete bölünmüş',
      );
    }
    if (pkgs.length === 1) {
      return { packaged: true, packageNumber: pkgs[0] };
    }
    if (active.length === 0) {
      throw refused('HB_NO_ACTIVE_LINES', 'Aktif sipariş kalemi yok');
    }
    if (active.length > 1) {
      throw refused('HB_CARRIER_MULTI_LINE', 'Önce siparişi paketleyin');
    }
    return { packaged: false, lineId: active[0].externalLineId };
  }

  private async fetchLiveDetail(
    credentials: Readonly<Record<string, string>>,
    accountId: string,
    externalOrderNo: string,
  ): Promise<HbOrderDetail> {
    await this.takeBudget(accountId);
    const detail = await this.readLive(() =>
      this.adapter.getOrderDetail(credentials, externalOrderNo),
    );
    if (detail.invalidLines > 0) {
      throw new HttpException(
        {
          code: 'CHANNEL_BAD_RESPONSE',
          message: 'Hepsiburada sipariş detayı okunamadı',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    return detail;
  }

  private async takeBudget(accountId: string): Promise<void> {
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
        { code: e.code, message: 'Hepsiburada bilgisi alınamadı' },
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
              'Hepsiburada net yanıt vermedi; sonuç belirsiz, siparişleri yeniden çekin',
          },
          HttpStatus.GATEWAY_TIMEOUT,
        );
      }
      throw new HttpException(
        { code: e.code, message: 'Hepsiburada işlemi kabul etmedi' },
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
        this.log.error(
          `hepsiburada order action audit failed for order ${order.id}`,
        ),
      );
  }
}
