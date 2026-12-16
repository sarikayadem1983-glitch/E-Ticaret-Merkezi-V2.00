import 'server-only';
import type { ProductScope } from '@/lib/product-scope';
import { serverEnv } from './env';
import type { RefreshResult, TokenPair } from './session-manager';

/** Who the BFF is acting for. The IP comes from server.mjs, never from client headers. */
export interface ClientContext {
  ip: string;
  userAgent: string;
  /**
   * FKC-06: product view of the request host (FATURAKES_HOSTS). Sent as X-TM-Product so the
   * backend picks mail link origins from its own fixed list; never a URL.
   */
  product?: ProductScope;
}

const TIMEOUT_MS = 10_000;
/** Image uploads: decoding, re-encoding and storing take longer. */
const RAW_TIMEOUT_MS = 60_000;
/** AI generation waits for a model (max 60 s per call, bulk stops after 45 s). */
const SLOW_TIMEOUT_MS = 120_000;

/**
 * Calls the backend API. The URL is always built from BACKEND_URL plus a
 * path chosen by the BFF, so the BFF can never be pointed at another host.
 */
export async function backendFetch(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    /** Raw bytes sent instead of JSON. */
    raw?: Uint8Array<ArrayBuffer>;
    /** Waits longer: the backend calls an AI provider. */
    slow?: boolean;
    accessToken?: string;
    /** INT-04: a marketplace's webhook key, passed through. */
    apiKey?: string;
    client: ClientContext;
    search?: URLSearchParams;
  },
): Promise<Response> {
  const { backendUrl, production } = serverEnv();
  const url = new URL(`/api/v1/${path}`, backendUrl);
  if (url.origin !== backendUrl.origin) throw new Error('Geçersiz backend yolu');
  if (init.search) url.search = init.search.toString();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Forwarded-For': init.client.ip,
    'User-Agent': init.client.userAgent.slice(0, 512),
  };
  if (init.apiKey) headers['x-api-key'] = init.apiKey;
  if (init.client.product === 'faturakes') headers['X-TM-Product'] = 'faturakes';
  // INF-11: in production the backend refuses plain HTTP (ENFORCE_HTTPS) unless a trusted proxy
  // reports HTTPS. The BFF is that proxy: it only serves an https APP_ORIGIN, and the hop to the
  // backend is the private container network. The backend's TRUST_PROXY must list the BFF.
  if (production) headers['X-Forwarded-Proto'] = 'https';
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.raw) headers['Content-Type'] = 'application/octet-stream';
  if (init.accessToken) headers.Authorization = `Bearer ${init.accessToken}`;

  return fetch(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(
      init.slow ? SLOW_TIMEOUT_MS : init.raw ? RAW_TIMEOUT_MS : TIMEOUT_MS,
    ),
  });
}

export async function refreshTokens(
  refreshToken: string,
  client: ClientContext,
): Promise<RefreshResult> {
  let res: Response;
  try {
    res = await backendFetch('auth/refresh', {
      method: 'POST',
      body: { refreshToken },
      client,
    });
  } catch {
    return { kind: 'unavailable' };
  }
  if (res.ok) {
    const { data } = (await res.json()) as { data: TokenPair };
    return { kind: 'ok', tokens: data };
  }
  if (res.status === 401) return { kind: 'invalid' };
  const retryAfter = Number(res.headers.get('retry-after')) || undefined;
  return { kind: 'unavailable', retryAfter };
}
