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
function invalid(): never {
  throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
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
