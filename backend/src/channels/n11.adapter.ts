import { Injectable } from '@nestjs/common';
import {
  channelDefinition,
  type ChannelAdapter,
  type ConnectionResult,
} from './channel-adapter.js';
import { SyncError, httpFailure } from '../sync/sync-errors.js';

type Credentials = Readonly<Record<string, string>>;
export interface N11Listing {
  /** n11 product id (stable external id). */
  n11Id: string;
  /** Seller stock code; matches the local variant SKU. */
  stockCode: string;
  /** Current sale price and stock; only when the response carries valid ones. */
  price?: string;
  stock?: number;
}
export interface N11StockPriceItem {
  stockCode: string;
  quantity: number;
  salePrice: number;
  listPrice: number;
}
/** Supported n11 partial line cancel reason codes. */
export const N11_CANCEL_REASONS = [61, 62, 63, 64, 65] as const;
export type N11CancelReason = (typeof N11_CANCEL_REASONS)[number];
/** Supported n11 return claim deny reason codes. */
export const N11_DENY_REASONS = [1, 2, 3, 21, 22, 41] as const;
export type N11DenyReason = (typeof N11_DENY_REASONS)[number];
/** Valid n11 numeric identifier (claim id, order line id). */
export const N11_CLAIM_ID = /^[0-9]{1,15}$/;

const N11_SEGMENT = /^[\w.-]{1,64}$/;
const N11_TASK_ID = /^[0-9]{1,15}$/;
const MAX_SOAP_BYTES = 2 * 1024 * 1024;

const N11_CANCEL_REASON_LABELS: Readonly<Record<N11CancelReason, string>> = {
  61: 'Stok tükendi',
  62: 'Kusurlu/defolu/bozuk ürün',
  63: 'Hatalı fiyat',
  64: 'Mücbir sebep',
  65: 'Diğer',
};

export interface N11OrderCargo {
  provider: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
}

export interface N11OrderLine {
  externalLineId: string;
  /** n11 product id (matches the external id stored by INT-N11-01). */
  n11Id: string;
  stockCode: string;
  name: string;
  quantity: number;
  unitPrice: string;
  discount: string;
  vatRate: string | null;
  channelDiscount: string;
  productBarcode: string | null;
  lineTotal: string;
  status: string;
}
export interface N11Order {
  /** Shipment package id: one local order per package. */
  packageId: string;
  orderNumber: string;
  orderedAt: Date;
  currency: string;
  status: string;
  cargo: N11OrderCargo;
  campaignCode: string | null;
  shipBy: Date | null;
  lines: N11OrderLine[];
}
export interface N11OrderPage {
  orders: N11Order[];
  /** Rows in the response, usable or not. 0 ends the listing. */
  count: number;
}
export interface N11Claim {
  claimId: string;
  status: string | null;
  requestedAt: string | null;
  orderNumber: string | null;
  productName: string | null;
  quantity: number | null;
  reason: string | null;
}
export interface N11ClaimsPage {
  items: N11Claim[];
  /** Rows in the response, usable or not. */
  count: number;
  pageCount: number;
}
export type N11TaskStatus = 'PENDING' | 'SUCCESS' | 'FAILED';
export type N11TaskState = 'PENDING' | 'DONE' | 'REJECTED';
export interface N11ListingPrice {
  salePrice: string | null;
  listPrice: string | null;
  currency: string;
}
export interface N11Page {
  items: N11Listing[];
  /** Rows in the response, usable or not. 0 ends the listing. */
  count: number;
}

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
    throw new Error('Invalid n11 base URL');
  return url.href.replace(/\/$/, '');
}
function money(v: unknown): string | null {
  const raw = record(v) ? (v.amount ?? v.value) : v;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = typeof raw === 'string' ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e9)
    return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}
function positivePrice(v: unknown): string | null {
  const raw = record(v) ? (v.amount ?? v.value) : v;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = typeof raw === 'string' ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 1e9)
    return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}
function validPriceNumber(v: unknown): v is number {
  return (
    typeof v === 'number' &&
    Number.isFinite(v) &&
    v > 0 &&
    v <= 1e9 &&
    Math.round(v * 100) / 100 === v
  );
}
function str(v: unknown): string {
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
  const raw =
    typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : typeof v === 'string'
        ? v
        : null;
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > max || hasControl(trimmed)) return null;
  return trimmed;
}
function httpsUrl(v: unknown): string | null {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw || raw.length > 500 || hasControl(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}
function parseMsDate(v: unknown): Date | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
function parseOrderedAt(histories: unknown): Date | null {
  if (!Array.isArray(histories)) return null;
  let minMs: number | null = null;
  for (const h of histories) {
    if (!record(h)) continue;
    const d = parseMsDate(h.createdDate);
    if (!d) continue;
    const ms = d.getTime();
    if (minMs === null || ms < minMs) minMs = ms;
  }
  return minMs === null ? null : new Date(minMs);
}
function parseVatRate(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100)
    return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}
function parseOrders(body: unknown): N11OrderPage {
  const arrays: unknown[] = Array.isArray(body)
    ? [body]
    : record(body)
      ? Object.values(body).filter(Array.isArray)
      : [];
  const rows = arrays[0];
  if (arrays.length !== 1 || !Array.isArray(rows)) return invalid();
  const orders = rows.flatMap((row: unknown): N11Order[] => {
    if (!record(row)) return [];
    const packageId = ident(row.id);
    const orderNumber = ident(row.orderNumber);
    const orderedAt = parseOrderedAt(row.packageHistories);
    const rawLines = row.lines;
    if (
      !packageId ||
      !orderNumber ||
      !N11_SEGMENT.test(packageId) ||
      !N11_SEGMENT.test(orderNumber) ||
      !orderedAt ||
      !Array.isArray(rawLines) ||
      rawLines.length === 0 ||
      rawLines.length > 500
    )
      return [];
    const lines: N11OrderLine[] = [];
    for (const l of rawLines) {
      if (!record(l)) return [];
      const externalLineId = ident(l.orderLineId);
      const n11Id = ident(l.productId ?? l.n11ProductId);
      const stockCode = ident(l.stockCode ?? l.sellerCode);
      const quantity = l.quantity;
      const unitPrice = money(l.price);
      const lineTotal = money(l.sellerInvoiceAmount);
      const channelDiscount =
        l.totalMallDiscountPrice === undefined ||
        l.totalMallDiscountPrice === null
          ? '0.00'
          : money(l.totalMallDiscountPrice);
      if (
        !externalLineId ||
        !N11_SEGMENT.test(externalLineId) ||
        !n11Id ||
        !stockCode ||
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 10_000 ||
        unitPrice === null ||
        lineTotal === null ||
        channelDiscount === null
      )
        return [];
      const diffCents =
        Math.round(Number(unitPrice) * 100) * quantity -
        Math.round(Number(lineTotal) * 100);
      // Unit price rounding may leave the invoice up to a cent per unit higher.
      if (diffCents < -quantity) return [];
      const discountCents = Math.max(0, diffCents);
      lines.push({
        externalLineId,
        n11Id,
        stockCode,
        name: str(l.productName ?? l.name).trim().slice(0, 300) || stockCode,
        quantity,
        unitPrice,
        discount: (discountCents / 100).toFixed(2),
        vatRate: parseVatRate(l.vatRate),
        channelDiscount,
        productBarcode: cleanText(l.barcode, 100),
        lineTotal,
        status: str(l.orderItemLineItemStatusName).trim(),
      });
    }
    return [
      {
        packageId,
        orderNumber,
        orderedAt,
        currency: 'TRY',
        status: str(row.shipmentPackageStatus).trim(),
        cargo: {
          provider: cleanText(row.cargoProviderName, 120),
          trackingNumber: cleanText(row.cargoSenderNumber, 100),
          trackingUrl: httpsUrl(row.cargoTrackingLink),
        },
        campaignCode: cleanText(row.cargoTrackingNumber, 100),
        shipBy: parseMsDate(row.agreedDeliveryDate),
        lines,
      },
    ];
  });
  return { orders, count: rows.length };
}
function stripControl(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 32 && code !== 127) out += s[i];
  }
  return out;
}
function xmlEscape(value: string | number): string {
  return stripControl(String(value))
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
function xmlTag(name: string, value: string | number = ''): string {
  return `<${name}>${xmlEscape(value)}</${name}>`;
}
function soapEnvelope(
  c: Credentials,
  requestName: string,
  innerXml: string,
): string {
  const auth = `<auth>${xmlTag('appKey', c.appKey)}${xmlTag('appSecret', c.appSecret)}</auth>`;
  return (
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sch="http://www.n11.com/ws/schemas">' +
    '<soapenv:Header/>' +
    '<soapenv:Body>' +
    `<sch:${requestName}>${auth}${innerXml}</sch:${requestName}>` +
    '</soapenv:Body>' +
    '</soapenv:Envelope>'
  );
}
function stripXmlComments(xml: string): string {
  let out = '';
  let pos = 0;
  while (pos < xml.length) {
    const start = xml.indexOf('<!--', pos);
    if (start === -1) {
      out += xml.slice(pos);
      break;
    }
    out += xml.slice(pos, start);
    const end = xml.indexOf('-->', start + 4);
    if (end === -1) break;
    pos = end + 3;
  }
  return out;
}
function xmlAll(xml: string, tag: string): string[] {
  const out: string[] = [];
  const openRe = new RegExp(
    `<(?:[A-Za-z_][\\w.-]*:)?${tag}(?:\\s[^>]*)?>`,
    'g',
  );
  const closeRe = new RegExp(`</(?:[A-Za-z_][\\w.-]*:)?${tag}\\s*>`, 'g');
  let pos = 0;
  while (pos < xml.length) {
    openRe.lastIndex = pos;
    const open = openRe.exec(xml);
    if (!open) break;
    if (open[0].endsWith('/>')) {
      pos = open.index + open[0].length;
      continue;
    }
    const start = open.index + open[0].length;
    closeRe.lastIndex = start;
    const close = closeRe.exec(xml);
    if (!close) break;
    out.push(xml.slice(start, close.index));
    pos = close.index + close[0].length;
  }
  return out;
}
function xmlFirst(xml: string, tag: string): string | null {
  const items = xmlAll(xml, tag);
  return items.length > 0 ? items[0] : null;
}
function xmlText(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value =
    trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')
      ? trimmed.slice(9, -3).trim()
      : trimmed
          .replace(
            /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
            (match, entity: string) => {
              if (entity === 'amp') return '&';
              if (entity === 'lt') return '<';
              if (entity === 'gt') return '>';
              if (entity === 'quot') return '"';
              if (entity === 'apos') return "'";
              const cp = entity.startsWith('#x')
                ? Number.parseInt(entity.slice(2), 16)
                : Number.parseInt(entity.slice(1), 10);
              return Number.isFinite(cp) && cp >= 0x20 && cp <= 0x10ffff
                ? String.fromCodePoint(cp)
                : '';
            },
          )
          .trim();
  return value || null;
}
function parseDmyDate(raw: string | null): string | null {
  if (!raw) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  )
    return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}
async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = response.headers?.get?.('content-length');
  if (contentLength && /^\d+$/.test(contentLength.trim())) {
    if (Number(contentLength.trim()) > maxBytes) {
      await response.body?.cancel();
      return invalid();
    }
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            return invalid();
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return invalid();
  return text;
}
function parseSoapResponse(xml: string, responseTag: string): string {
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) return invalid();
  const clean = stripXmlComments(xml);
  const body = xmlFirst(clean, responseTag);
  if (body === null) return invalid();
  const result = xmlFirst(body, 'result');
  if (result === null) return invalid();
  const status = xmlText(xmlFirst(result, 'status'))?.toLowerCase();
  if (status === 'success') return body;
  if (status === 'failure') {
    const errorCode = xmlText(xmlFirst(result, 'errorCode'));
    if (errorCode === 'maxCallLimit.reached') {
      throw new SyncError('CHANNEL_RATE_LIMITED', 'rate_limited');
    }
    throw new SyncError('CHANNEL_REJECTED', 'permanent');
  }
  return invalid();
}
function invalid(): never {
  throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function ident(v: unknown): string | null {
  const s =
    typeof v === 'number' && Number.isSafeInteger(v)
      ? String(v)
      : typeof v === 'string'
        ? v.trim()
        : null;
  return s &&
    s.length <= 100 &&
    !Array.from(s).some(
      (ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127,
    )
    ? s
    : null;
}
// Accept a bare array or one unambiguous array in a response envelope. A bad
// envelope fails the job; a bad row is only counted.
function parse(body: unknown): N11Page {
  const arrays: unknown[] = Array.isArray(body)
    ? [body]
    : record(body)
      ? Object.values(body).filter(Array.isArray)
      : [];
  const rows = arrays[0];
  if (arrays.length !== 1 || !Array.isArray(rows)) return invalid();
  const items = rows.flatMap((row: unknown) => {
    if (!record(row)) return [];
    const n11Id = ident(row.id ?? row.n11ProductId ?? row.productId);
    const stockCode = ident(row.stockCode ?? row.sellerCode);
    if (!n11Id || !stockCode) return [];
    const item: N11Listing = { n11Id, stockCode };
    const raw = row.salePrice ?? row.price;
    const priceText =
      typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '';
    if (/^\d{1,9}(\.\d{1,2})?$/.test(priceText) && Number(priceText) > 0)
      item.price = priceText;
    const qty = row.quantity ?? row.stock;
    if (typeof qty === 'number' && Number.isInteger(qty) && qty >= 0)
      item.stock = qty;
    return [item];
  });
  return { items, count: rows.length };
}

@Injectable()
export class N11Adapter implements ChannelAdapter {
  readonly definition = channelDefinition('n11')!;
  private readonly api = base(
    process.env.N11_API_BASE || 'https://api.n11.com',
  );

  /** READ-ONLY shipment packages of a date range, one page (`page` starts at 0). */
  async listPackages(
    c: Credentials,
    q: { from: Date; to: Date; page: number; size: number },
  ): Promise<N11OrderPage> {
    this.checkCredentials(c);
    try {
      const response = await fetch(
        this.api +
          '/rest/delivery/v1/shipmentPackages?startDate=' +
          q.from.getTime() +
          '&endDate=' +
          q.to.getTime() +
          '&orderByField=true&orderByDirection=DESC&page=' +
          q.page +
          '&size=' +
          q.size,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: this.headers(c),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
      return parseOrders(body);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** READ-ONLY live lookup of one shipment package by order number and package id. */
  async getPackage(
    c: Credentials,
    q: { orderNumber: string; packageId: string },
  ): Promise<N11Order | null> {
    this.checkCredentials(c);
    if (!N11_SEGMENT.test(q.orderNumber) || !N11_SEGMENT.test(q.packageId)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    try {
      const response = await fetch(
        `${this.api}/rest/delivery/v1/shipmentPackages?orderNumber=${encodeURIComponent(q.orderNumber)}&packageIds=${encodeURIComponent(q.packageId)}&page=0&size=10`,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: this.headers(c),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
      const page = parseOrders(body);
      return (
        page.orders.find(
          (o) => o.packageId === q.packageId && o.orderNumber === q.orderNumber,
        ) ?? null
      );
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** WRITES Picking status (approval) for 1-500 order lines. */
  async approveLines(
    c: Credentials,
    lineIds: readonly string[],
  ): Promise<{ approved: string[]; refused: string[] }> {
    this.checkCredentials(c);
    if (
      !Array.isArray(lineIds) ||
      lineIds.length === 0 ||
      lineIds.length > 500 ||
      !lineIds.every(
        (id) => typeof id === 'string' && N11_CLAIM_ID.test(id),
      ) ||
      new Set(lineIds).size !== lineIds.length
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    try {
      const response = await fetch(`${this.api}/rest/order/v1/update`, {
        method: 'PUT',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: this.headers(c, true),
        body: JSON.stringify({
          lines: lineIds.map((id) => ({ lineId: Number(id) })),
          status: 'Picking',
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch(() => null);
      if (!record(body) || !Array.isArray(body.content)) return invalid();
      const byId = new Map<string, string>();
      for (const entry of body.content) {
        if (!record(entry)) continue;
        const rawId = entry.lineId;
        const lineId =
          typeof rawId === 'number' && Number.isSafeInteger(rawId)
            ? String(rawId)
            : typeof rawId === 'string'
              ? rawId.trim()
              : null;
        const st = typeof entry.status === 'string' ? entry.status.trim() : '';
        if (!lineId || !st) continue;
        const upper = st.toUpperCase();
        const prev = byId.get(lineId);
        if (prev !== undefined && prev !== upper) return invalid();
        byId.set(lineId, upper);
      }
      const approved: string[] = [];
      const refused: string[] = [];
      for (const id of lineIds) {
        const st = byId.get(id);
        if (!st) return invalid();
        if (st === 'SUCCESS') approved.push(id);
        else refused.push(id);
      }
      return { approved, refused };
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** WRITES partial or full cancellation for one Picking order line via SOAP. */
  async cancelLine(
    c: Credentials,
    req: { lineId: string; quantity: number; reasonId: N11CancelReason },
  ): Promise<void> {
    this.checkCredentials(c);
    if (
      typeof req.lineId !== 'string' ||
      !N11_CLAIM_ID.test(req.lineId) ||
      typeof req.quantity !== 'number' ||
      !Number.isInteger(req.quantity) ||
      req.quantity < 1 ||
      req.quantity > 10_000 ||
      !N11_CANCEL_REASONS.includes(req.reasonId)
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const inner =
      xmlTag('orderItemId', req.lineId) +
      xmlTag('cancelQuantity', req.quantity) +
      xmlTag('cancelReasonTypeId', req.reasonId) +
      xmlTag('cancelReasonDescription', N11_CANCEL_REASON_LABELS[req.reasonId]);
    await this.soapCall(
      c,
      '/ws/claimCancelService/',
      'ClaimCancelPartialRequest',
      'ClaimCancelPartialResponse',
      inner,
    );
  }

  /** READ-ONLY waiting return claims (status REQUESTED), one page (`page` starts at 0). */
  async listWaitingClaims(
    c: Credentials,
    q: { page: number },
  ): Promise<N11ClaimsPage> {
    this.checkCredentials(c);
    if (
      typeof q.page !== 'number' ||
      !Number.isInteger(q.page) ||
      q.page < 0 ||
      q.page > 1000
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const inner =
      `<searchData>${xmlTag('status', 'REQUESTED')}</searchData>` +
      `<pagingData>${xmlTag('currentPage', q.page)}</pagingData>`;
    const body = await this.soapCall(
      c,
      '/ws/returnService/',
      'ClaimReturnListRequest',
      'ClaimReturnListResponse',
      inner,
    );
    const listXml = xmlFirst(body, 'claimReturnList') ?? body;
    const rawNodes = xmlAll(listXml, 'claimReturn');
    const items: N11Claim[] = [];
    for (const node of rawNodes) {
      const claimId = xmlText(
        xmlFirst(node, 'claimReturnId') ?? xmlFirst(node, 'id'),
      );
      if (!claimId || !N11_CLAIM_ID.test(claimId)) continue;
      const qtyRaw = xmlText(xmlFirst(node, 'quantity'));
      const qtyNum = qtyRaw && /^\d{1,5}$/.test(qtyRaw) ? Number(qtyRaw) : NaN;
      const quantity =
        Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= 10_000
          ? qtyNum
          : null;
      // Buyer personal data and free-text descriptions are intentionally never read.
      items.push({
        claimId,
        status: cleanText(xmlText(xmlFirst(node, 'status')), 64),
        requestedAt: parseDmyDate(xmlText(xmlFirst(node, 'requestDate'))),
        orderNumber: cleanText(xmlText(xmlFirst(node, 'orderNumber')), 64),
        productName: cleanText(xmlText(xmlFirst(node, 'productName')), 300),
        quantity,
        reason: cleanText(xmlText(xmlFirst(node, 'returnReasonType')), 200),
      });
    }
    const pagingXml = xmlFirst(body, 'pagingData');
    const pageCountRaw = pagingXml
      ? xmlText(xmlFirst(pagingXml, 'pageCount'))
      : null;
    const parsedPageCount =
      pageCountRaw && /^\d{1,6}$/.test(pageCountRaw)
        ? Number(pageCountRaw)
        : null;
    const pageCount = parsedPageCount ?? (rawNodes.length > 0 ? 1 : 0);
    return { items, count: rawNodes.length, pageCount };
  }

  /** WRITES approval of one return claim via SOAP. */
  async approveClaim(c: Credentials, claimId: string): Promise<void> {
    this.checkCredentials(c);
    if (typeof claimId !== 'string' || !N11_CLAIM_ID.test(claimId)) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    await this.soapCall(
      c,
      '/ws/returnService/',
      'ClaimReturnApproveRequest',
      'ClaimReturnApproveResponse',
      xmlTag('claimReturnId', claimId),
    );
  }

  /** WRITES denial of one return claim via SOAP. Empty shipping/media tags are always sent. */
  async denyClaim(
    c: Credentials,
    req: { claimId: string; reasonId: N11DenyReason; note: string },
  ): Promise<void> {
    this.checkCredentials(c);
    const note = typeof req.note === 'string' ? req.note.trim() : '';
    if (
      typeof req.claimId !== 'string' ||
      !N11_CLAIM_ID.test(req.claimId) ||
      !N11_DENY_REASONS.includes(req.reasonId) ||
      note.length === 0 ||
      note.length > 500
    ) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    const returnShipmentType = req.reasonId === 41 ? '' : 'CAMPAIGN';
    const inner =
      xmlTag('claimReturnId', req.claimId) +
      xmlTag('denyReasonId', req.reasonId) +
      xmlTag('denyReasonNote', note) +
      xmlTag('returnShipmentType', returnShipmentType) +
      xmlTag('shipmentCompanyId', '') +
      xmlTag('trackingNumber', '') +
      xmlTag('deliveryReceiptNumber', '') +
      xmlTag('imageFirstUrl', '') +
      xmlTag('imageSecondUrl', '') +
      xmlTag('imageThirdUrl', '') +
      xmlTag('videoUrl', '');
    await this.soapCall(
      c,
      '/ws/returnService/',
      'ClaimReturnDenyRequest',
      'ClaimReturnDenyResponse',
      inner,
    );
  }

  private async soapCall(
    c: Credentials,
    path: string,
    requestTag: string,
    responseTag: string,
    innerXml: string,
  ): Promise<string> {
    const envelope = soapEnvelope(c, requestTag, innerXml);
    try {
      const response = await fetch(this.api + path, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: '""',
        },
        body: envelope,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const xml = await readBoundedText(response, MAX_SOAP_BYTES);
      return parseSoapResponse(xml, responseTag);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** Seller product query, one page (`page` starts at 0). */
  async page(
    c: Credentials,
    { page, size }: { page: number; size: number },
  ): Promise<N11Page> {
    if (
      !this.definition.credentialFields.every(
        (f) => c[f.key] && (!f.pattern || f.pattern.test(c[f.key])),
      )
    )
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
    try {
      const response = await fetch(
        this.api + '/ms/product-query?page=' + page + '&size=' + size,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: {
            appkey: c.appKey,
            appsecret: c.appSecret,
            Accept: 'application/json',
          },
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
      return parse(body);
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  private headers(c: Credentials, json = false): Record<string, string> {
    return {
      appkey: c.appKey,
      appsecret: c.appSecret,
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

  /** READ-ONLY live lookup of one product listing by exact seller stock code. */
  async getListing(
    c: Credentials,
    stockCode: string,
  ): Promise<N11ListingPrice | null> {
    this.checkCredentials(c);
    const sc = ident(stockCode);
    if (typeof stockCode !== 'string' || sc !== stockCode) {
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    }
    try {
      const response = await fetch(
        `${this.api}/ms/product-query?stockCode=${encodeURIComponent(stockCode)}&page=0&size=20`,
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
      const body: unknown = await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
      if (!record(body) || !Array.isArray(body.content)) return invalid();
      const matches = body.content.filter(
        (row): row is Record<string, unknown> =>
          record(row) &&
          typeof row.stockCode === 'string' &&
          row.stockCode === stockCode,
      );
      if (matches.length !== 1) return null;
      const row = matches[0];
      return {
        salePrice: positivePrice(row.salePrice),
        listPrice: positivePrice(row.listPrice),
        currency: str(row.currencyType).trim(),
      };
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** WRITES stock and sale price (asynchronous n11 task); returns the task id. */
  async updateStockPrice(
    c: Credentials,
    items: readonly N11StockPriceItem[],
  ): Promise<string> {
    this.checkCredentials(c);
    if (items.length === 0 || items.length > 50)
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    const seen = new Set<string>();
    for (const i of items) {
      const sc = ident(i.stockCode);
      if (
        typeof i.stockCode !== 'string' ||
        sc !== i.stockCode ||
        seen.has(sc) ||
        !validPriceNumber(i.salePrice) ||
        !validPriceNumber(i.listPrice) ||
        Math.round(i.listPrice * 100) < Math.round(i.salePrice * 100) ||
        typeof i.quantity !== 'number' ||
        !Number.isSafeInteger(i.quantity) ||
        i.quantity < 0
      ) {
        throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
      }
      seen.add(sc);
    }
    const integrator = process.env.N11_INTEGRATOR?.trim() || 'ETicaretMerkezi';
    try {
      const response = await fetch(
        this.api + '/ms/product/tasks/price-stock-update',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
          headers: this.headers(c, true),
          body: JSON.stringify({
            payload: {
              integrator,
              skus: items.map((i) => ({
                stockCode: i.stockCode,
                listPrice: i.listPrice,
                salePrice: i.salePrice,
                quantity: i.quantity,
                currencyType: 'TL',
              })),
            },
          }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch(() => null);
      if (!record(body)) return invalid();
      if (str(body.status).trim().toUpperCase() === 'REJECT') {
        throw new SyncError('CHANNEL_REJECTED', 'permanent');
      }
      const id = body.id ?? body.taskId;
      const text =
        typeof id === 'number' && Number.isSafeInteger(id)
          ? String(id)
          : typeof id === 'string'
            ? id.trim()
            : null;
      if (!text || !N11_TASK_ID.test(text)) return invalid();
      return text;
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /** Per stock-code outcome of an update task. */
  async taskResult(
    c: Credentials,
    taskId: string,
  ): Promise<{ state: N11TaskState; items: Map<string, N11TaskStatus> }> {
    this.checkCredentials(c);
    if (typeof taskId !== 'string' || !N11_TASK_ID.test(taskId))
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    try {
      const response = await fetch(
        this.api + '/ms/product/task-details/page-query',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: this.headers(c, true),
          body: JSON.stringify({
            taskId: Number(taskId),
            pageable: { page: 0, size: 1000 },
          }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const body: unknown = await response.json().catch(() => null);
      if (!record(body)) return invalid();
      const rawStatus = str(body.status).trim().toUpperCase();
      const state: N11TaskState =
        rawStatus === 'PROCESSED'
          ? 'DONE'
          : rawStatus === 'REJECT'
            ? 'REJECTED'
            : rawStatus === 'IN_QUEUE'
              ? 'PENDING'
              : invalid();
      const rows =
        record(body.skus) && Array.isArray(body.skus.content)
          ? body.skus.content
          : [];
      const items = new Map<string, N11TaskStatus>();
      for (const row of rows) {
        if (!record(row)) continue;
        const code = ident(row.itemCode);
        if (!code) continue;
        const st = str(row.status).trim().toUpperCase();
        items.set(
          code,
          st === 'SUCCESS' ? 'SUCCESS' : st === 'FAIL' ? 'FAILED' : 'PENDING',
        );
      }
      return { state, items };
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  async testConnection(c: Credentials): Promise<ConnectionResult> {
    try {
      await this.page(c, { page: 0, size: 1 });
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
