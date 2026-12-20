import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  channelDefinition,
  type ChannelAdapter,
  type ConnectionResult,
} from './channel-adapter.js';
import { SyncError, httpFailure } from '../sync/sync-errors.js';

type Credentials = Readonly<Record<string, string>>;
export interface AmazonListing {
  /** Seller SKU (stable external id; matches the local variant SKU). */
  sku: string;
  asin: string | null;
  /** Current offer price, when the listing carries one. */
  price?: string;
  /** Fulfillable quantity, when the listing carries one. */
  stock?: number;
}
export interface AmazonStockPriceItem {
  sku: string;
  quantity: number;
  price: number;
}
export type AmazonUpdateResult = 'ACCEPTED' | 'INVALID' | 'SKIPPED_UNKNOWN';
export interface AmazonOrderLine {
  externalLineId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}
export interface AmazonOrder {
  amazonOrderId: string;
  /** Amazon OrderStatus as sent (Unshipped, Shipped, Canceled ...). */
  status: string;
  orderedAt: Date;
  currency: string;
}
export interface AmazonOrderPage {
  orders: AmazonOrder[];
  /** Rows in the response, usable or not. */
  count: number;
  nextToken: string | null;
}
export interface AmazonPage {
  items: AmazonListing[];
  /** Rows in the response, usable or not. */
  count: number;
  /** Token for the next page; null on the last one. */
  nextToken: string | null;
}

function base(value: string, what: string) {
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
    throw new Error('Invalid Amazon ' + what + ' URL');
  return url.href.replace(/\/$/, '');
}
function invalid(): never {
  throw new SyncError('CHANNEL_BAD_RESPONSE', 'transient');
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
/** Marketplaces we write prices for, with their currency (Turkey only for now). */
const WRITE_CURRENCY: Readonly<Record<string, string>> = {
  A33AVAJ2PDY3EV: 'TRY',
};
const SKU = /^[\x21-\x7E ]{1,40}$/;

function parseListings(body: unknown): AmazonPage {
  if (!record(body) || !Array.isArray(body.items)) return invalid();
  const items = body.items.flatMap((row: unknown): AmazonListing[] => {
    if (!record(row)) return [];
    const sku = row.sku;
    if (typeof sku !== 'string' || !SKU.test(sku) || sku.trim() !== sku)
      return [];
    const summary = Array.isArray(row.summaries) ? row.summaries[0] : null;
    const asin = record(summary) ? text(summary.asin) : '';
    const item: AmazonListing = {
      sku,
      asin: /^[A-Z0-9]{10}$/.test(asin) ? asin : null,
    };
    const offers = Array.isArray(row.offers) ? row.offers[0] : null;
    const price =
      record(offers) && record(offers.price) ? offers.price.amount : undefined;
    const priceText =
      typeof price === 'number' || typeof price === 'string'
        ? String(price)
        : '';
    if (/^\d{1,9}(\.\d{1,2})?$/.test(priceText) && Number(priceText) > 0)
      item.price = priceText;
    const fulfillment = Array.isArray(row.fulfillmentAvailability)
      ? row.fulfillmentAvailability[0]
      : null;
    const qty = record(fulfillment) ? fulfillment.quantity : undefined;
    if (typeof qty === 'number' && Number.isInteger(qty) && qty >= 0)
      item.stock = qty;
    return [item];
  });
  const pagination = record(body.pagination) ? body.pagination : {};
  const next = text(pagination.nextToken);
  return {
    items,
    count: body.items.length,
    nextToken: next && next.length <= 2000 ? next : null,
  };
}

@Injectable()
export class AmazonAdapter implements ChannelAdapter {
  readonly definition = channelDefinition('amazon')!;
  private readonly api = base(
    process.env.AMAZON_SPAPI_BASE || 'https://sellingpartnerapi-eu.amazon.com',
    'SP-API',
  );
  private readonly lwa = base(
    process.env.AMAZON_LWA_BASE || 'https://api.amazon.com',
    'LWA',
  );
  /** Access tokens live about an hour; cached per credential set, never logged. */
  private readonly tokens = new Map<string, { token: string; until: number }>();

  private checkCredentials(c: Credentials) {
    if (
      !this.definition.credentialFields.every(
        (f) => c[f.key] && (!f.pattern || f.pattern.test(c[f.key])),
      )
    )
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
  }

  /** Login with Amazon: exchanges the refresh token for a short-lived access token. */
  private async accessToken(c: Credentials): Promise<string> {
    const key = createHash('sha256')
      .update(c.lwaClientId + '\0' + c.lwaClientSecret + '\0' + c.refreshToken)
      .digest('hex');
    const hit = this.tokens.get(key);
    if (hit && hit.until > Date.now()) return hit.token;
    const response = await fetch(this.lwa + '/auth/o2/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: c.refreshToken,
        client_id: c.lwaClientId,
        client_secret: c.lwaClientSecret,
      }).toString(),
    });
    if (response.status === 400 || response.status === 401) {
      await response.body?.cancel();
      // invalid_grant / invalid_client: the stored credentials are wrong.
      throw new SyncError('CHANNEL_AUTH_FAILED', 'auth');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw httpFailure(response.status, response.headers.get('retry-after'));
    }
    const body: unknown = await response.json().catch(() => null);
    const token = record(body) ? body.access_token : undefined;
    const ttl = record(body) ? Number(body.expires_in) : NaN;
    if (typeof token !== 'string' || !token || token.length > 4000)
      return invalid();
    for (const [k, v] of this.tokens)
      if (v.until <= Date.now()) this.tokens.delete(k);
    this.tokens.set(key, {
      token,
      until:
        Date.now() + Math.max(60, Math.min(ttl || 3600, 3600) - 120) * 1000,
    });
    return token;
  }

  private async get(c: Credentials, path: string): Promise<unknown> {
    this.checkCredentials(c);
    try {
      const token = await this.accessToken(c);
      const response = await fetch(this.api + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'x-amz-access-token': token, Accept: 'application/json' },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      return await response.json().catch((e: unknown) => {
        if (e instanceof SyntaxError) return invalid();
        throw e;
      });
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  private async send(
    c: Credentials,
    method: 'GET' | 'PATCH',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    this.checkCredentials(c);
    try {
      const token = await this.accessToken(c);
      const response = await fetch(this.api + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          'x-amz-access-token': token,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return { status: 404, json: null };
      }
      if (!response.ok && response.status !== 400) {
        await response.body?.cancel();
        throw httpFailure(response.status, response.headers.get('retry-after'));
      }
      const json: unknown = await response.json().catch(() => null);
      return { status: response.status, json };
    } catch (e) {
      if (e instanceof SyncError) throw e;
      throw new SyncError('NETWORK_UNAVAILABLE', 'transient');
    }
  }

  /**
   * WRITES price and stock of ONE listing (Listings Items API, PATCH). The
   * product type is read from the listing first (Amazon requires it). The
   * answer is synchronous: ACCEPTED, INVALID, or SKIPPED_UNKNOWN when Amazon
   * does not know the SKU.
   */
  async updateListing(
    c: Credentials,
    item: AmazonStockPriceItem,
  ): Promise<AmazonUpdateResult> {
    if (!SKU.test(item.sku) || item.quantity < 0 || !(item.price > 0))
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    const currency = WRITE_CURRENCY[c.marketplaceId ?? ''];
    if (!currency)
      throw new SyncError('MARKETPLACE_NOT_SUPPORTED', 'permanent');
    const path =
      '/listings/2021-08-01/items/' +
      encodeURIComponent(c.sellerId ?? '') +
      '/' +
      encodeURIComponent(item.sku);
    const mp = 'marketplaceIds=' + encodeURIComponent(c.marketplaceId ?? '');
    const current = await this.send(
      c,
      'GET',
      path + '?' + mp + '&includedData=summaries',
    );
    if (current.status === 404) return 'SKIPPED_UNKNOWN';
    const summary =
      record(current.json) && Array.isArray(current.json.summaries)
        ? current.json.summaries[0]
        : null;
    const productType = record(summary) ? text(summary.productType) : '';
    if (!/^[A-Z0-9_]{1,80}$/.test(productType)) return invalid();
    const patched = await this.send(c, 'PATCH', path + '?' + mp, {
      productType,
      patches: [
        {
          op: 'replace',
          path: '/attributes/purchasable_offer',
          value: [
            {
              marketplace_id: c.marketplaceId,
              currency,
              our_price: [{ schedule: [{ value_with_tax: item.price }] }],
            },
          ],
        },
        {
          op: 'replace',
          path: '/attributes/fulfillment_availability',
          value: [
            {
              fulfillment_channel_code: 'DEFAULT',
              quantity: Math.trunc(item.quantity),
            },
          ],
        },
      ],
    });
    const status = record(patched.json) ? text(patched.json.status) : '';
    return patched.status === 200 && status === 'ACCEPTED'
      ? 'ACCEPTED'
      : 'INVALID';
  }

  /**
   * READ-ONLY: orders created after `createdAfter` (Orders API v0). No buyer or
   * address data is requested (restricted PII needs a Restricted Data Token and
   * is not used).
   */
  async listOrders(
    c: Credentials,
    opts: { createdAfter: Date; nextToken?: string | null },
  ): Promise<AmazonOrderPage> {
    const q = new URLSearchParams(
      opts.nextToken
        ? { NextToken: opts.nextToken }
        : {
            MarketplaceIds: c.marketplaceId ?? '',
            CreatedAfter: opts.createdAfter.toISOString(),
            MaxResultsPerPage: '50',
          },
    );
    const body = await this.get(c, '/orders/v0/orders?' + q.toString());
    const payload = record(body) && record(body.payload) ? body.payload : null;
    if (!payload || !Array.isArray(payload.Orders)) return invalid();
    const orders = payload.Orders.flatMap((row: unknown): AmazonOrder[] => {
      if (!record(row)) return [];
      const id = text(row.AmazonOrderId);
      const date = new Date(text(row.PurchaseDate));
      const total = record(row.OrderTotal) ? row.OrderTotal : null;
      const currency = total ? text(total.CurrencyCode).toUpperCase() : 'TRY';
      if (
        !/^\d{3}-\d{7}-\d{7}$/.test(id) ||
        Number.isNaN(date.getTime()) ||
        !/^[A-Z]{3}$/.test(currency)
      )
        return [];
      return [
        {
          amazonOrderId: id,
          status: text(row.OrderStatus),
          orderedAt: date,
          currency,
        },
      ];
    });
    const next = text(payload.NextToken);
    return {
      orders,
      count: payload.Orders.length,
      nextToken: next && next.length <= 2000 ? next : null,
    };
  }

  /** READ-ONLY: line items of one order; null when any line is unusable. */
  async orderItems(
    c: Credentials,
    amazonOrderId: string,
  ): Promise<AmazonOrderLine[] | null> {
    if (!/^\d{3}-\d{7}-\d{7}$/.test(amazonOrderId))
      throw new SyncError('SYNC_INVALID_PAYLOAD', 'permanent');
    const body = await this.get(
      c,
      '/orders/v0/orders/' + amazonOrderId + '/orderItems',
    );
    const payload = record(body) && record(body.payload) ? body.payload : null;
    if (!payload || !Array.isArray(payload.OrderItems)) return invalid();
    const lines: AmazonOrderLine[] = [];
    for (const row of payload.OrderItems) {
      if (!record(row)) return null;
      const id = text(row.OrderItemId);
      const sku = text(row.SellerSKU);
      const qty = row.QuantityOrdered;
      const price = record(row.ItemPrice) ? Number(row.ItemPrice.Amount) : NaN;
      if (
        !/^[\w-]{1,64}$/.test(id) ||
        !SKU.test(sku) ||
        typeof qty !== 'number' ||
        !Number.isInteger(qty) ||
        qty < 1 ||
        qty > 10_000 ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > 1e9
      )
        return null;
      const total = Math.round(price * 100);
      lines.push({
        externalLineId: id,
        sku,
        name: text(row.Title).slice(0, 300) || sku,
        quantity: qty,
        unitPrice: (Math.round(total / qty) / 100).toFixed(2),
        lineTotal: (total / 100).toFixed(2),
      });
    }
    return lines.length > 0 && lines.length <= 500 ? lines : null;
  }

  /** READ-ONLY: seller listings (Listings Items API, searchListingsItems), one page. */
  async listings(
    c: Credentials,
    opts: { pageSize: number; pageToken?: string | null },
  ): Promise<AmazonPage> {
    const q = new URLSearchParams({
      marketplaceIds: c.marketplaceId ?? '',
      includedData: 'summaries,offers,fulfillmentAvailability',
      pageSize: String(opts.pageSize),
    });
    if (opts.pageToken) q.set('pageToken', opts.pageToken);
    const body = await this.get(
      c,
      '/listings/2021-08-01/items/' +
        encodeURIComponent(c.sellerId ?? '') +
        '?' +
        q.toString(),
    );
    return parseListings(body);
  }

  async testConnection(c: Credentials): Promise<ConnectionResult> {
    try {
      this.checkCredentials(c);
      await this.get(c, '/sellers/v1/marketplaceParticipations');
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
