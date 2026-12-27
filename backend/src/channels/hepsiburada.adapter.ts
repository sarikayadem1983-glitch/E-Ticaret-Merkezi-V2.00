import { Injectable } from '@nestjs/common';
import {
  channelDefinition,
  type ChannelAdapter,
  type ConnectionResult,
} from './channel-adapter.js';
import { SyncError, httpFailure } from '../sync/sync-errors.js';

type Credentials = Readonly<Record<string, string>>;
export type Source = 'listings' | 'catalog';
export interface Listing {
  hbSku: string;
  merchantSku: string;
  /** Current sale price and sellable stock; only when the response carries valid ones. */
  price?: string;
  stock?: number;
}
export interface InventoryItem {
  hepsiburadaSku: string;
  availableStock: number;
  price: number;
}

/** Valid Hepsiburada OMS identifier (order number, package number, line id). */
export const HB_ID = /^[\w.-]{1,64}$/;
/** Valid Hepsiburada claim number (numeric). */
export const HB_CLAIM_NO = /^\d{1,20}$/;
/** Supported Hepsiburada merchant cancel reason codes. */
export const HB_CANCEL_REASONS = [12, 21, 30, 80, 81, 82, 83, 2023] as const;
export type HbCancelReason = (typeof HB_CANCEL_REASONS)[number];
/** Supported Hepsiburada claim acceptance outcomes. */
export const HB_CLAIM_FINALIZE = ['Refund', 'Change'] as const;
export type HbClaimFinalize = (typeof HB_CLAIM_FINALIZE)[number];
/** Supported Hepsiburada claim rejection reasons. */
export const HB_CLAIM_REJECT_REASONS = [
  'CustomerReturnedWrongItem',
  'ProductIsDamaged',
  'MissingQuantity',
  'ProductNotDefective',
  'ProductSentComplete',
  'MissingItemOrPartCannotBeSupplied',
  'Other',
] as const;
export type HbClaimRejectReason = (typeof HB_CLAIM_REJECT_REASONS)[number];
/** Upper bound for a decoded PDF cargo label (5 MB). */
export const MAX_HB_LABEL_BYTES = 5 * 1024 * 1024;

const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Formats a Date as `yyyy-MM-dd HH:mm` in fixed Turkey time (UTC+3). */
export function formatHbDate(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  const tr = new Date(date.getTime() + TR_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${tr.getUTCFullYear()}-${pad(tr.getUTCMonth() + 1)}-${pad(tr.getUTCDate())} ` +
    `${pad(tr.getUTCHours())}:${pad(tr.getUTCMinutes())}`
  );
}

export interface HbOrderLine {
  externalLineId: string;
  orderNumber: string;
  orderedAt: Date;
  /** Hepsiburada SKU (matches the external id stored by INT-HB-01). */
  hbSku: string;
  merchantSku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  currency: string;
  vatRate: string | null;
  status: string;
  packageNumber: string | null;
}

export interface HbOpenLinesPage {
  lines: HbOrderLine[];
  /** Order numbers whose row failed parsing; the whole order must be skipped. */
  badOrderNumbers: string[];
  /** Malformed rows without a usable order number. */
  badUnknownCount: number;
  /** Raw rows in the response (usable or not). Used for pagination. */
  count: number;
}

export interface HbOrderDetail {
  orderNumber: string;
  orderedAt: Date | null;
  lines: HbOrderLine[];
  /** Number of malformed lines in the detail response. */
  invalidLines: number;
}

export interface HbPackage {
  packageNumber: string;
  barcode: string | null;
  cargoCompany: string | null;
  status: string;
  lines: HbOrderLine[];
}

export interface HbPackagesPage {
  packages: HbPackage[];
  /** Order numbers affected by a malformed package item; the whole order must be skipped. */
  badOrderNumbers: string[];
  /** Malformed rows without a usable order number. */
  badUnknownCount: number;
  /** Raw package entries in the response. Used for pagination. */
  count: number;
}

export type HbPackageStageEndpoint = 'shipped' | 'delivered' | 'undelivered';

export interface HbPackageStageRef {
  packageNumber: string;
  orderNumbers: string[];
}

export interface HbPackageStagePage {
  items: HbPackageStageRef[];
  /** Raw rows in the response. Used for pagination. */
  count: number;
}

export interface HbCancelledOrdersPage {
  orderNumbers: string[];
  /** Raw rows in the response. Used for pagination. */
  count: number;
}

export interface HbPackageLineRequest {
  id: string;
  quantity: number;
}

export interface HbCreatePackageRequest {
  lineItemRequests: readonly HbPackageLineRequest[];
  parcelQuantity?: number;
  deci?: number;
}

export interface HbCreatedPackage {
  packageNumber: string;
  barcode: string | null;
}

export interface HbInTransitRequest {
  trackingNumber: string;
  trackingUrl?: string;
  shippedDate: Date;
}

export interface HbCarrier {
  code: string;
  name: string;
}

export interface HbClaim {
  claimNumber: string;
  status: string | null;
  createdAt: string | null;
  orderNumber: string | null;
}

export interface HbClaimsPage {
  items: HbClaim[];
  /** Raw rows in the response. Used for pagination. */
  count: number;
}

export type UploadStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

function base(value: string) {
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid Hepsiburada base URL');
  return url.href.replace(/\/$/, '');
}
function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > max || hasControl(trimmed)) return null;
  return trimmed;
}
/** Decimal money string with 2 digits, or null. Accepts numbers and numeric strings. */
function money(v: unknown): string | null {
  const raw = record(v) ? (v.amount ?? v.value) : v;
  const n = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e9)
    return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}
function currencyOf(...values: unknown[]): string {
  for (const v of values) {
    if (record(v) && typeof v.currency === 'string') {
      const c = v.currency.trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(c)) return c;
    }
  }
  return 'TRY';
}
function parseVatRate(v: unknown): string | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100
    ? String(v)
    : null;
}
function parseId(v: unknown): string | null {
  const s =
    typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : typeof v === 'string'
        ? v.trim()
        : '';
  return HB_ID.test(s) ? s : null;
}
function parseDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string' || !v.trim()) return null;
  // A date-time without a zone is Turkey time, never the server's own zone.
  const s = v.trim();
  const d = new Date(
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)
      ? s.replace(' ', 'T') + '+03:00'
      : s,
  );
  return Number.isNaN(d.getTime()) ? null : d;
}
function parseOrderLine(
  raw: unknown,
  fallback: {
    orderNumber?: string;
    orderedAt?: Date | null;
    status?: string;
    packageNumber?: string | null;
  } = {},
): HbOrderLine | null {
  if (!record(raw)) return null;
  const externalLineId = parseId(
    raw.id ?? raw.lineItemId ?? raw.Id ?? raw.LineItemId,
  );
  const orderNumber =
    parseId(raw.orderNumber ?? raw.OrderNumber) ?? fallback.orderNumber ?? null;
  const orderedAt =
    parseDate(raw.orderDate ?? raw.OrderDate) ?? fallback.orderedAt ?? null;
  const hbSkuRaw = raw.sku ?? raw.hbSku ?? raw.hepsiburadaSku ?? raw.Sku;
  const hbSku = typeof hbSkuRaw === 'string' ? hbSkuRaw.trim() : '';
  const merchantSkuRaw =
    raw.merchantSKU ?? raw.merchantSku ?? raw.MerchantSKU ?? raw.MerchantSku;
  const merchantSku =
    merchantSkuRaw === undefined || merchantSkuRaw === null
      ? ''
      : typeof merchantSkuRaw === 'string'
        ? merchantSkuRaw.trim()
        : null;
  const quantity = raw.quantity ?? raw.Quantity;
  const unitPriceRaw = raw.unitPrice ?? raw.price ?? raw.UnitPrice ?? raw.Price;
  const totalPriceRaw = raw.totalPrice ?? raw.TotalPrice;
  const unitPrice = money(unitPriceRaw);
  const lineTotal = money(totalPriceRaw);
  const pkgRaw = raw.packageNumber ?? raw.PackageNumber;
  let packageNumber: string | null;
  if (pkgRaw === undefined || pkgRaw === null || pkgRaw === '') {
    packageNumber = fallback.packageNumber ?? null;
  } else {
    const parsedPkg = parseId(pkgRaw);
    if (!parsedPkg) return null;
    packageNumber = parsedPkg;
  }
  if (
    !externalLineId ||
    !orderNumber ||
    !orderedAt ||
    !hbSku ||
    hbSku.length > 64 ||
    hasControl(hbSku) ||
    merchantSku === null ||
    merchantSku.length > 100 ||
    hasControl(merchantSku) ||
    typeof quantity !== 'number' ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 10_000 ||
    unitPrice === null ||
    lineTotal === null
  ) {
    return null;
  }
  const nameRaw = text(
    raw.name ?? raw.productName ?? raw.Name ?? raw.ProductName,
  )
    .trim()
    .slice(0, 300);
  return {
    externalLineId,
    orderNumber,
    orderedAt,
    hbSku,
    merchantSku,
    name: nameRaw || merchantSku || hbSku,
    quantity,
    unitPrice,
    lineTotal,
    currency: currencyOf(unitPriceRaw, totalPriceRaw),
    vatRate: parseVatRate(raw.vatRate ?? raw.VatRate),
    status: text(raw.status ?? raw.Status) || fallback.status || '',
    packageNumber,
  };
}
function extractItemsArray(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (record(body) && Array.isArray(body.items)) return body.items;
  return invalid();
}
function invalid(): never {
  throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function assertId(value: string): string {
  if (!HB_ID.test(value)) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return value;
}
function assertClaimNo(value: string): string {
  if (!HB_CLAIM_NO.test(value)) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return value;
}
function assertPageArgs(offset: number, limit: number, maxLimit: number): {
  offset: number;
  limit: number;
} {
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1
  ) {
    throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
  }
  return { offset, limit: Math.min(limit, maxLimit) };
}
function parseOpenLinesPage(body: unknown): HbOpenLinesPage {
  const rows = extractItemsArray(body);
  const lines: HbOrderLine[] = [];
  const badOrders = new Set<string>();
  let badUnknownCount = 0;
  for (const row of rows) {
    const parsed = parseOrderLine(row);
    if (parsed) {
      lines.push(parsed);
      continue;
    }
    const rawOrder = record(row)
      ? parseId(row.orderNumber ?? row.OrderNumber)
      : null;
    if (rawOrder) badOrders.add(rawOrder);
    else badUnknownCount += 1;
  }
  return {
    lines,
    badOrderNumbers: [...badOrders],
    badUnknownCount,
    count: rows.length,
  };
}
function parsePackagesPage(body: unknown): HbPackagesPage {
  if (!Array.isArray(body)) return invalid();
  const packages: HbPackage[] = [];
  const badOrders = new Set<string>();
  let badUnknownCount = 0;
  for (const row of body) {
    if (!record(row)) {
      badUnknownCount += 1;
      continue;
    }
    const packageNumber = parseId(row.packageNumber ?? row.PackageNumber);
    const rawItems = row.items ?? row.Items;
    const pkgDate = parseDate(row.orderDate ?? row.OrderDate);
    const pkgStatus = text(row.status ?? row.Status);
    if (!packageNumber || !Array.isArray(rawItems) || rawItems.length === 0) {
      let taintedAny = false;
      if (Array.isArray(rawItems)) {
        for (const item of rawItems) {
          const ord = record(item)
            ? parseId(item.orderNumber ?? item.OrderNumber)
            : null;
          if (ord) {
            badOrders.add(ord);
            taintedAny = true;
          }
        }
      }
      if (!taintedAny) badUnknownCount += 1;
      continue;
    }
    const lines: HbOrderLine[] = [];
    const pkgOrderNos = new Set<string>();
    let hasUnknownBadItem = false;
    for (const item of rawItems) {
      const ord = record(item)
        ? parseId(item.orderNumber ?? item.OrderNumber)
        : null;
      if (ord) pkgOrderNos.add(ord);
      const parsed = parseOrderLine(item, {
        orderedAt: pkgDate,
        status: pkgStatus || 'Packaged',
        packageNumber,
      });
      if (parsed) {
        lines.push(parsed);
      } else if (ord) {
        badOrders.add(ord);
      } else {
        hasUnknownBadItem = true;
      }
    }
    if (hasUnknownBadItem) {
      if (pkgOrderNos.size > 0) {
        for (const ord of pkgOrderNos) badOrders.add(ord);
      } else {
        badUnknownCount += 1;
      }
    }
    packages.push({
      packageNumber,
      barcode: cleanText(row.barcode ?? row.Barcode, 100),
      cargoCompany: cleanText(row.cargoCompany ?? row.CargoCompany, 100),
      status: pkgStatus,
      lines,
    });
  }
  return {
    packages,
    badOrderNumbers: [...badOrders],
    badUnknownCount,
    count: body.length,
  };
}
function parsePackageStagePage(body: unknown): HbPackageStagePage {
  const rows = extractItemsArray(body);
  const items: HbPackageStageRef[] = [];
  for (const row of rows) {
    if (!record(row)) continue;
    const packageNumber = parseId(row.PackageNumber ?? row.packageNumber);
    if (!packageNumber) continue;
    const orderSet = new Set<string>();
    const single = parseId(row.OrderNumber ?? row.orderNumber);
    if (single) orderSet.add(single);
    const list = row.OrderNumbers ?? row.orderNumbers;
    if (Array.isArray(list)) {
      for (const entry of list) {
        const parsed = parseId(entry);
        if (parsed) orderSet.add(parsed);
      }
    }
    if (orderSet.size === 0) continue;
    items.push({ packageNumber, orderNumbers: [...orderSet] });
  }
  return { items, count: rows.length };
}
function parseCancelledPage(body: unknown): HbCancelledOrdersPage {
  const rows = extractItemsArray(body);
  const orderNumbers: string[] = [];
  for (const row of rows) {
    if (!record(row)) continue;
    const orderNumber = parseId(row.orderNumber ?? row.OrderNumber);
    if (orderNumber) orderNumbers.push(orderNumber);
  }
  return { orderNumbers, count: rows.length };
}
function parseOrderDetail(
  body: unknown,
  requestedOrderNumber: string,
): HbOrderDetail {
  if (!record(body)) return invalid();
  const rawItems = body.items ?? body.Items;
  if (!Array.isArray(rawItems)) return invalid();
  const rootOrderNumber =
    parseId(body.orderNumber ?? body.OrderNumber) ?? requestedOrderNumber;
  const rootOrderedAt = parseDate(body.orderDate ?? body.OrderDate);
  const lines: HbOrderLine[] = [];
  let invalidLines = 0;
  for (const item of rawItems) {
    const parsed = parseOrderLine(item, {
      orderNumber: rootOrderNumber,
      orderedAt: rootOrderedAt,
    });
    if (parsed) lines.push(parsed);
    else invalidLines += 1;
  }
  return {
    orderNumber: rootOrderNumber,
    orderedAt: rootOrderedAt,
    lines,
    invalidLines,
  };
}
function parseCarriers(body: unknown): HbCarrier[] {
  const rows = Array.isArray(body)
    ? body
    : record(body)
      ? [body]
      : invalid();
  const seen = new Set<string>();
  const carriers: HbCarrier[] = [];
  for (const row of rows) {
    if (!record(row)) continue;
    const isActive = row.IsActive ?? row.isActive;
    if (isActive === false) continue;
    const code = cleanText(row.ShortName ?? row.shortName, 64);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const name = cleanText(row.Name ?? row.name, 120) ?? code;
    carriers.push({ code, name });
  }
  return carriers;
}
function parseLabelPdf(body: unknown): Buffer {
  if (!record(body) || !Array.isArray(body.data)) return invalid();
  if (body.data.length === 0) return invalid();
  if (body.data.length > 1) {
    throw new SyncError('CHANNEL_LABEL_MULTIPLE', 'permanent');
  }
  const entry = body.data[0];
  if (typeof entry !== 'string') return invalid();
  const cleaned = entry.replace(/\s+/g, '');
  if (
    cleaned.length === 0 ||
    cleaned.length % 4 !== 0 ||
    !BASE64_RE.test(cleaned)
  ) {
    return invalid();
  }
  const pdf = Buffer.from(cleaned, 'base64');
  if (
    pdf.length < 5 ||
    pdf.length > MAX_HB_LABEL_BYTES ||
    pdf.subarray(0, 5).toString('latin1') !== '%PDF-'
  ) {
    return invalid();
  }
  return pdf;
}
function parseClaimsPage(body: unknown): HbClaimsPage {
  let rows: unknown[];
  if (Array.isArray(body)) {
    rows = body;
  } else if (record(body)) {
    const candidate = body.items ?? body.data ?? body.claims;
    if (!Array.isArray(candidate)) return invalid();
    rows = candidate;
  } else {
    return invalid();
  }
  const items: HbClaim[] = [];
  for (const row of rows) {
    if (!record(row)) continue;
    const rawNo =
      row.claimNumber ?? row.number ?? row.ClaimNumber ?? row.Number;
    const claimNumber =
      typeof rawNo === 'number' && Number.isSafeInteger(rawNo)
        ? String(rawNo)
        : typeof rawNo === 'string'
          ? rawNo.trim()
          : '';
    if (!HB_CLAIM_NO.test(claimNumber)) continue;
    const status = cleanText(row.status ?? row.Status, 64);
    const createdAt = cleanText(
      row.createdAt ?? row.claimDate ?? row.CreatedAt ?? row.ClaimDate,
      64,
    );
    const rawOrder = row.orderNumber ?? row.OrderNumber;
    const orderNumber =
      typeof rawOrder === 'string' ? cleanText(rawOrder, 64) : null;
    items.push({ claimNumber, status, createdAt, orderNumber });
  }
  return { items, count: rows.length };
}
// Accept a bare array or a single unambiguous array in a response envelope.
// A bad envelope fails the job; a bad row is only counted, so one unlisted
// product cannot block every page after it.
export interface ListingPage {
  items: Listing[];
  count: number;
}
function parse(body: unknown, source: Source): ListingPage {
  const arrays: unknown[] = Array.isArray(body)
    ? [body]
    : record(body)
      ? Object.values(body).filter(Array.isArray)
      : [];
  const rows = arrays[0];
  if (arrays.length !== 1 || !Array.isArray(rows)) return invalid();
  const items = rows.flatMap((row: unknown) => {
    if (!record(row)) return [];
    const hbSku =
      source === 'catalog'
        ? row.hbSku
        : (row.hepsiburadaSku ?? row.HepsiburadaSku);
    const merchantSku = row.merchantSku ?? row.MerchantSku;
    if (
      typeof hbSku !== 'string' ||
      !hbSku.trim() ||
      hbSku.length > 64 ||
      typeof merchantSku !== 'string' ||
      !merchantSku.trim() ||
      merchantSku.length > 100 ||
      Array.from(hbSku + merchantSku).some((ch) => ch.charCodeAt(0) < 32)
    )
      return [];
    const item: Listing = { hbSku, merchantSku };
    const price = row.price ?? row.Price;
    const stock = row.availableStock ?? row.AvailableStock;
    const priceText =
      typeof price === 'number' || typeof price === 'string'
        ? String(price)
        : '';
    if (/^\d{1,9}(\.\d{1,2})?$/.test(priceText) && Number(priceText) > 0)
      item.price = priceText;
    if (typeof stock === 'number' && Number.isInteger(stock) && stock >= 0)
      item.stock = stock;
    return [item];
  });
  return { items, count: rows.length };
}
@Injectable()
export class HepsiburadaAdapter implements ChannelAdapter {
  readonly definition = channelDefinition('hepsiburada')!;
  private readonly listings = base(
    process.env.HEPSIBURADA_API_BASE ||
      'https://listing-external.hepsiburada.com',
  );
  private readonly oms = base(
    process.env.HEPSIBURADA_OMS_BASE || 'https://oms-external.hepsiburada.com',
  );
  private readonly catalog = base(
    process.env.HEPSIBURADA_CATALOG_BASE || 'https://mpop.hepsiburada.com',
  );
  /** `offset` drives listings, `page` drives the catalog. */
  async page(
    c: Credentials,
    source: Source,
    { page, offset, size }: { page: number; offset: number; size: number },
  ) {
    if (
      !this.definition.credentialFields.every(
        (f) => c[f.key] && (!f.pattern || f.pattern.test(c[f.key])),
      )
    )
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
    const url =
      source === 'listings'
        ? this.listings +
          '/listings/merchantid/' +
          c.merchantId +
          '?offset=' +
          offset +
          '&limit=' +
          size
        : this.catalog +
          '/product/api/products/all-products-of-merchant/' +
          c.merchantId +
          '?page=' +
          page +
          '&size=' +
          size;
    try {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(c.username + ':' + c.password).toString('base64'),
          'User-Agent': c.userAgent,
          Accept: 'application/json',
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
      return parse(body, source);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** READ-ONLY open order lines (OMS) for a date range (Turkey time UTC+3). */
  async listOpenOrderLines(
    c: Credentials,
    q: { from: Date; to: Date; offset: number; limit: number },
  ): Promise<HbOpenLinesPage> {
    const { offset, limit } = assertPageArgs(q.offset, q.limit, 100);
    const begin = encodeURIComponent(formatHbDate(q.from));
    const end = encodeURIComponent(formatHbDate(q.to));
    const body = await this.omsRequest(
      c,
      `/orders/merchantid/${encodeURIComponent(c.merchantId)}?begindate=${begin}&enddate=${end}&offset=${offset}&limit=${limit}`,
    );
    return parseOpenLinesPage(body);
  }

  /** READ-ONLY order detail (OMS) by order number. */
  async getOrderDetail(
    c: Credentials,
    orderNumber: string,
  ): Promise<HbOrderDetail> {
    const no = assertId(orderNumber);
    const body = await this.omsRequest(
      c,
      `/orders/merchantid/${encodeURIComponent(c.merchantId)}/ordernumber/${encodeURIComponent(no)}`,
    );
    return parseOrderDetail(body, no);
  }

  /** READ-ONLY cancelled orders list (OMS) for a date range (limit max 50). */
  async listCancelledOrders(
    c: Credentials,
    q: { from: Date; to: Date; offset: number; limit: number },
  ): Promise<HbCancelledOrdersPage> {
    const { offset, limit } = assertPageArgs(q.offset, q.limit, 50);
    const begin = encodeURIComponent(formatHbDate(q.from));
    const end = encodeURIComponent(formatHbDate(q.to));
    const body = await this.omsRequest(
      c,
      `/orders/merchantid/${encodeURIComponent(c.merchantId)}/cancelled?begindate=${begin}&enddate=${end}&offset=${offset}&limit=${limit}`,
    );
    return parseCancelledPage(body);
  }

  /** READ-ONLY packages list (OMS, limit max 10, capital `Offset`). */
  async listPackages(
    c: Credentials,
    q: { from: Date; to: Date; offset: number; limit: number },
  ): Promise<HbPackagesPage> {
    const { offset, limit } = assertPageArgs(q.offset, q.limit, 10);
    const begin = encodeURIComponent(formatHbDate(q.from));
    const end = encodeURIComponent(formatHbDate(q.to));
    const body = await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}?begindate=${begin}&enddate=${end}&Offset=${offset}&limit=${limit}`,
    );
    return parsePackagesPage(body);
  }

  /** READ-ONLY package stage list: shipped, delivered or undelivered (limit max 50). */
  async listPackagesByStage(
    c: Credentials,
    stage: HbPackageStageEndpoint,
    q: { from: Date; to: Date; offset: number; limit: number },
  ): Promise<HbPackageStagePage> {
    if (
      stage !== 'shipped' &&
      stage !== 'delivered' &&
      stage !== 'undelivered'
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const { offset, limit } = assertPageArgs(q.offset, q.limit, 50);
    const begin = encodeURIComponent(formatHbDate(q.from));
    const end = encodeURIComponent(formatHbDate(q.to));
    const body = await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/${stage}?begindate=${begin}&enddate=${end}&offset=${offset}&limit=${limit}`,
    );
    return parsePackageStagePage(body);
  }

  /** WRITES a new Hepsiburada package from open order lines. */
  async createPackage(
    c: Credentials,
    req: HbCreatePackageRequest,
  ): Promise<HbCreatedPackage> {
    if (
      !Array.isArray(req.lineItemRequests) ||
      req.lineItemRequests.length === 0 ||
      req.lineItemRequests.length > 500 ||
      !req.lineItemRequests.every(
        (l) =>
          HB_ID.test(l.id) &&
          Number.isInteger(l.quantity) &&
          l.quantity >= 1 &&
          l.quantity <= 10_000,
      ) ||
      new Set(req.lineItemRequests.map((l) => l.id)).size !==
        req.lineItemRequests.length
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (
      req.parcelQuantity !== undefined &&
      (!Number.isInteger(req.parcelQuantity) ||
        req.parcelQuantity < 1 ||
        req.parcelQuantity > 99)
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    if (
      req.deci !== undefined &&
      (!Number.isFinite(req.deci) || req.deci <= 0 || req.deci > 1000)
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const body = await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}`,
      {
        method: 'POST',
        body: {
          lineItemRequests: req.lineItemRequests.map((l) => ({
            id: l.id,
            quantity: l.quantity,
          })),
          ...(req.parcelQuantity !== undefined
            ? { parcelQuantity: req.parcelQuantity }
            : {}),
          ...(req.deci !== undefined ? { deci: req.deci } : {}),
        },
      },
    );
    if (!record(body)) return invalid();
    const packageNumber = parseId(body.packageNumber ?? body.PackageNumber);
    if (!packageNumber) return invalid();
    return {
      packageNumber,
      barcode: cleanText(body.barcode ?? body.Barcode, 100),
    };
  }

  /** WRITES unpack for an existing Hepsiburada package. */
  async unpackPackage(c: Credentials, packageNumber: string): Promise<void> {
    const pkg = assertId(packageNumber);
    await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/unpack`,
      { method: 'POST', body: {}, allowEmpty: true },
    );
  }

  /** WRITES in-transit (own-carrier shipment) for a Hepsiburada package. */
  async markInTransit(
    c: Credentials,
    packageNumber: string,
    req: HbInTransitRequest,
  ): Promise<void> {
    const pkg = assertId(packageNumber);
    const trackingNumber = cleanText(req.trackingNumber, 64);
    if (!trackingNumber || Number.isNaN(req.shippedDate.getTime())) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    let trackingUrl: string | undefined;
    if (req.trackingUrl !== undefined) {
      const rawUrl = cleanText(req.trackingUrl, 500);
      if (!rawUrl) throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
      try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:' || u.username || u.password) {
          throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
        }
        trackingUrl = u.href;
      } catch (e) {
        if (e instanceof SyncError) throw e;
        throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
      }
    }
    await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/intransit`,
      {
        method: 'POST',
        body: {
          trackingNumber,
          ...(trackingUrl !== undefined ? { trackingUrl } : {}),
          shippedDate: req.shippedDate.toISOString(),
        },
        allowEmpty: true,
      },
    );
  }

  /** WRITES delivered (own-carrier delivery) for a Hepsiburada package. */
  async markDelivered(
    c: Credentials,
    packageNumber: string,
    receivedDate: Date,
  ): Promise<void> {
    const pkg = assertId(packageNumber);
    if (Number.isNaN(receivedDate.getTime())) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/deliver`,
      {
        method: 'POST',
        body: { receivedDate: receivedDate.toISOString() },
        allowEmpty: true,
      },
    );
  }

  /** READ-ONLY list of active changeable cargo companies for a package. */
  async listChangeableCarriersForPackage(
    c: Credentials,
    packageNumber: string,
  ): Promise<HbCarrier[]> {
    const pkg = assertId(packageNumber);
    const body = await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/changablecargocompanies`,
    );
    return parseCarriers(body);
  }

  /** READ-ONLY list of active changeable cargo companies for an unpackaged line. */
  async listChangeableCarriersForLine(
    c: Credentials,
    lineId: string,
  ): Promise<HbCarrier[]> {
    const id = assertId(lineId);
    const body = await this.omsRequest(
      c,
      `/delivery/changeablecargocompanies/merchantid/${encodeURIComponent(c.merchantId)}/orderlineid/${encodeURIComponent(id)}`,
    );
    return parseCarriers(body);
  }

  /** WRITES cargo company change for a packaged order. */
  async changePackageCarrier(
    c: Credentials,
    packageNumber: string,
    shortName: string,
  ): Promise<void> {
    const pkg = assertId(packageNumber);
    const carrier = cleanText(shortName, 64);
    if (!carrier) throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/changecargocompany`,
      {
        method: 'PUT',
        body: { CargoCompanyShortName: carrier },
        allowEmpty: true,
      },
    );
  }

  /** WRITES cargo company change for an unpackaged order line. */
  async changeLineCarrier(
    c: Credentials,
    lineId: string,
    shortName: string,
  ): Promise<void> {
    const id = assertId(lineId);
    const carrier = cleanText(shortName, 64);
    if (!carrier) throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    await this.omsRequest(
      c,
      `/lineitems/merchantid/${encodeURIComponent(c.merchantId)}/orderlineid/${encodeURIComponent(id)}/cargocompany`,
      {
        method: 'PUT',
        body: { CargoCompanyShortName: carrier },
        allowEmpty: true,
      },
    );
  }

  /** WRITES merchant cancellation for a single unpackaged order line. */
  async cancelLineByMerchant(
    c: Credentials,
    lineId: string,
    reasonId: HbCancelReason,
  ): Promise<void> {
    const id = assertId(lineId);
    if (!HB_CANCEL_REASONS.includes(reasonId)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.omsRequest(
      c,
      `/lineitems/merchantid/${encodeURIComponent(c.merchantId)}/id/${encodeURIComponent(id)}/cancelbymerchant`,
      {
        method: 'POST',
        body: { reasonId },
        allowEmpty: true,
      },
    );
  }

  /** READ-ONLY PDF cargo label for a package (single label, max 5 MB). */
  async getPackageLabel(
    c: Credentials,
    packageNumber: string,
  ): Promise<Buffer> {
    const pkg = assertId(packageNumber);
    const body = await this.omsRequest(
      c,
      `/packages/merchantid/${encodeURIComponent(c.merchantId)}/packagenumber/${encodeURIComponent(pkg)}/labels?format=pdf`,
    );
    return parseLabelPdf(body);
  }

  /** READ-ONLY list of claims in AwaitingAction status (limit max 100). */
  async listWaitingClaims(
    c: Credentials,
    q: { offset: number; limit?: number },
  ): Promise<HbClaimsPage> {
    const { offset, limit } = assertPageArgs(q.offset, q.limit ?? 100, 100);
    const body = await this.omsRequest(
      c,
      `/claims/merchantId/${encodeURIComponent(c.merchantId)}/status/AwaitingAction?offset=${offset}&limit=${limit}`,
    );
    return parseClaimsPage(body);
  }

  /** WRITES acceptance of a return claim. */
  async acceptClaim(
    c: Credentials,
    claimNumber: string,
    finalizedWith: HbClaimFinalize,
  ): Promise<void> {
    const no = assertClaimNo(claimNumber);
    if (!HB_CLAIM_FINALIZE.includes(finalizedWith)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.omsRequest(c, `/claims/number/${encodeURIComponent(no)}/accept`, {
      method: 'POST',
      body: { FinalizedWith: finalizedWith },
      allowEmpty: true,
    });
  }

  /** WRITES rejection of a return claim. */
  async rejectClaim(
    c: Credentials,
    claimNumber: string,
    reason: HbClaimRejectReason,
    statement: string,
  ): Promise<void> {
    const no = assertClaimNo(claimNumber);
    const trimmed = typeof statement === 'string' ? statement.trim() : '';
    if (
      !HB_CLAIM_REJECT_REASONS.includes(reason) ||
      trimmed.length === 0 ||
      trimmed.length > 500
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.omsRequest(c, `/claims/number/${encodeURIComponent(no)}/reject`, {
      method: 'POST',
      body: { ClaimRejectionReason: reason, MerchantStatement: trimmed },
      allowEmpty: true,
    });
  }

  private async omsRequest(
    c: Credentials,
    path: string,
    opts: {
      method?: 'GET' | 'POST' | 'PUT';
      body?: unknown;
      allowEmpty?: boolean;
      timeoutMs?: number;
    } = {},
  ): Promise<unknown> {
    this.checkCredentials(c);
    const method = opts.method ?? 'GET';
    const hasBody = opts.body !== undefined;
    let response: Response;
    try {
      response = await fetch(this.oms + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        headers: this.headers(c, hasBody),
        ...(hasBody ? { body: JSON.stringify(opts.body) } : {}),
      });
    } catch (e) {
      if (e instanceof SyncError) throw e;
      if (
        e instanceof Error &&
        (e.name === 'AbortError' || e.name === 'TimeoutError')
      ) {
        throw new SyncError('CHANNEL_TIMEOUT', 'transient');
      }
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw httpFailure(response.status, response.headers.get('retry-after'));
    }
    if (opts.allowEmpty && response.status === 204) {
      await response.body?.cancel();
      return null;
    }
    let raw: string;
    try {
      raw = await response.text();
    } catch {
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
    if (raw.trim() === '') {
      if (opts.allowEmpty) return null;
      return invalid();
    }
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      // A 2xx write may be acknowledged with plain text: it was accepted.
      if (opts.allowEmpty) return null;
      return invalid();
    }
  }

  private headers(c: Credentials, json = false): Record<string, string> {
    return {
      Authorization:
        'Basic ' +
        Buffer.from(c.username + ':' + c.password).toString('base64'),
      'User-Agent': c.userAgent,
      Accept: 'application/json',
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    };
  }
  private checkCredentials(c: Credentials) {
    if (
      !this.definition.credentialFields.every(
        (f) => c[f.key] && (!f.pattern || f.pattern.test(c[f.key])),
      )
    )
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
  }
  /** WRITES stock and price (Hepsiburada inventory upload); returns the upload id. */
  async updateInventory(
    c: Credentials,
    items: readonly InventoryItem[],
  ): Promise<string> {
    this.checkCredentials(c);
    if (items.length === 0 || items.length > 50)
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    try {
      const response = await fetch(
        this.listings +
          '/listings/merchantid/' +
          c.merchantId +
          '/inventory-uploads',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: this.headers(c, true),
          body: JSON.stringify(items),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch(() => null);
      const id = record(body) ? (body.id ?? body.Id) : undefined;
      if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return invalid();
      return id;
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }
  /** Per-SKU outcome of an inventory upload. */
  async uploadResult(
    c: Credentials,
    uploadId: string,
  ): Promise<{ completed: boolean; items: Map<string, UploadStatus> }> {
    this.checkCredentials(c);
    if (!/^[\w-]{1,64}$/.test(uploadId))
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    try {
      const response = await fetch(
        this.listings +
          '/listings/merchantid/' +
          c.merchantId +
          '/inventory-uploads/id/' +
          uploadId,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: this.headers(c),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch(() => null);
      if (!record(body)) return invalid();
      const rows = body.listings ?? body.items ?? body.Items;
      const items = new Map<string, UploadStatus>();
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!record(row)) continue;
        const sku = row.hepsiburadaSku ?? row.HepsiburadaSku;
        const status = text(row.status ?? row.Status).toUpperCase();
        if (typeof sku !== 'string') continue;
        items.set(
          sku,
          status === 'DONE' || status === 'SUCCESS' || status === 'SUCCEEDED'
            ? 'SUCCESS'
            : status === 'FAILED' || status === 'ERROR'
              ? 'FAILED'
              : 'PENDING',
        );
      }
      const state = text(body.status ?? body.Status).toUpperCase();
      return {
        completed: ['DONE', 'COMPLETED', 'SUCCESS', 'FAILED'].includes(state),
        items,
      };
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }
  async testConnection(c: Credentials): Promise<ConnectionResult> {
    try {
      await this.page(c, 'listings', { page: 0, offset: 0, size: 1 });
      return { ok: true };
    } catch (e) {
      const code = e instanceof SyncError ? e.code : '';
      return {
        ok: false,
        code:
          code === 'CHANNEL_AUTH_FAILED'
            ? 'INVALID_CREDENTIALS'
            : code === 'CHANNEL_FORBIDDEN'
              ? 'FORBIDDEN'
              : 'UNAVAILABLE',
      };
    }
  }
}
