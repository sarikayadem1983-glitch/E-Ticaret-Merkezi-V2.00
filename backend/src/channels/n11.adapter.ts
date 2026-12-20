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
    return n11Id && stockCode ? [{ n11Id, stockCode }] : [];
  });
  return { items, count: rows.length };
}

@Injectable()
export class N11Adapter implements ChannelAdapter {
  readonly definition = channelDefinition('n11')!;
  private readonly api = base(
    process.env.N11_API_BASE || 'https://api.n11.com',
  );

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
