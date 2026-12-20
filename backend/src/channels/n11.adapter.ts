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
}
export interface N11OrderLine {
  externalLineId: string;
  /** n11 product id (matches the external id stored by INT-N11-01). */
  n11Id: string;
  stockCode: string;
  name: string;
  quantity: number;
  unitPrice: string;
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
  lines: N11OrderLine[];
}
export interface N11OrderPage {
  orders: N11Order[];
  /** Rows in the response, usable or not. 0 ends the listing. */
  count: number;
}
export type N11TaskStatus = 'PENDING' | 'SUCCESS' | 'FAILED';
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
  const n = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e9)
    return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}
function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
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
    const packageId = ident(row.id ?? row.packageId);
    const orderNumber = ident(row.orderNumber ?? row.orderId);
    const rawDate = row.orderDate ?? row.createdDate ?? row.creationDate;
    const date = new Date(typeof rawDate === 'number' ? rawDate : str(rawDate));
    const rawLines = row.lines ?? row.orderItems ?? row.items;
    if (
      !packageId ||
      !orderNumber ||
      !/^[\w./-]{1,64}$/.test(packageId) ||
      !/^[\w./-]{1,64}$/.test(orderNumber) ||
      Number.isNaN(date.getTime()) ||
      !Array.isArray(rawLines) ||
      rawLines.length === 0 ||
      rawLines.length > 500
    )
      return [];
    const lines: N11OrderLine[] = [];
    for (const l of rawLines) {
      if (!record(l)) return [];
      const externalLineId = ident(l.id ?? l.orderLineId ?? l.orderItemId);
      const n11Id = ident(l.productId ?? l.n11ProductId);
      const stockCode = ident(l.stockCode ?? l.sellerCode);
      const quantity = l.quantity;
      const unitPrice = money(l.price ?? l.unitPrice);
      const lineTotal = money(l.dueAmount ?? l.totalPrice) ?? unitPrice;
      if (
        !externalLineId ||
        !/^[\w./-]{1,64}$/.test(externalLineId) ||
        !n11Id ||
        !stockCode ||
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 10_000 ||
        unitPrice === null ||
        lineTotal === null
      )
        return [];
      lines.push({
        externalLineId,
        n11Id,
        stockCode,
        name: str(l.productName ?? l.name).slice(0, 300) || stockCode,
        quantity,
        unitPrice,
        lineTotal,
        status: str(l.status ?? l.orderItemStatus ?? row.status),
      });
    }
    return [
      {
        packageId,
        orderNumber,
        orderedAt: date,
        currency: 'TRY',
        status: str(row.status ?? row.shipmentPackageStatus),
        lines,
      },
    ];
  });
  return { orders, count: rows.length };
}
function invalid(): never {
  throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function ident(v: unknown): string | null {
  const s = typeof v === 'number' ? String(v) : v;
  return typeof s === 'string' &&
    s.trim() &&
    s.length <= 100 &&
    !Array.from(s).some((ch) => ch.charCodeAt(0) < 32)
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
          '&page=' +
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

  /** WRITES stock and sale price (asynchronous n11 task); returns the task id. */
  async updateStockPrice(
    c: Credentials,
    items: readonly N11StockPriceItem[],
  ): Promise<string> {
    this.checkCredentials(c);
    if (items.length === 0 || items.length > 50)
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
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
              skus: items.map((i) => ({
                stockCode: i.stockCode,
                quantity: i.quantity,
                salePrice: i.salePrice,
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
      const id = record(body) ? (body.id ?? body.taskId) : undefined;
      const text = typeof id === 'number' ? String(id) : id;
      if (typeof text !== 'string' || !/^[\w-]{1,64}$/.test(text))
        return invalid();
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
  ): Promise<{ completed: boolean; items: Map<string, N11TaskStatus> }> {
    this.checkCredentials(c);
    if (!/^[\w-]{1,64}$/.test(taskId))
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    try {
      const response = await fetch(
        this.api + '/ms/product/task-details/' + taskId,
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
      const rows = body.skus ?? body.items ?? body.content;
      const items = new Map<string, N11TaskStatus>();
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!record(row) || typeof row.stockCode !== 'string') continue;
        const st = str(row.status).toUpperCase();
        items.set(
          row.stockCode,
          st === 'SUCCESS' || st === 'DONE' || st === 'COMPLETED'
            ? 'SUCCESS'
            : st === 'FAILED' || st === 'REJECT' || st === 'ERROR'
              ? 'FAILED'
              : 'PENDING',
        );
      }
      const state = str(body.status).toUpperCase();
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
