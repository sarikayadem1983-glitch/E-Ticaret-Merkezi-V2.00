import 'server-only';
import type { ClientContext } from './backend-client';
import { scopeForRequestHost } from '@/lib/product-scope';
import { serverEnv } from './env';

/** Same shape as the backend: `{ error: { code, message, details } }`. */
export function errorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message, details: [] } },
    { status, headers: { 'Cache-Control': 'no-store', ...headers } },
  );
}

export const unauthenticated = () =>
  errorResponse(401, 'UNAUTHENTICATED', 'Oturum açmanız gerekiyor');

/** Set by server.mjs from the socket and the trusted proxy list; clients cannot spoof it. */
export function clientContext(req: Request): ClientContext {
  return {
    ip: req.headers.get('x-tm-client-ip') ?? 'unknown',
    userAgent: req.headers.get('user-agent') ?? '',
    product: scopeForRequestHost(req.headers.get('host')),
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-tm-csrf';

/**
 * CSRF defence for cookie-authenticated requests, on top of SameSite=Lax:
 * 1. Origin must be exactly one of the app's origins (browsers always send it on POST/PATCH/DELETE).
 * 2. Sec-Fetch-Site, when sent, must be same-origin.
 * 3. A custom header must be present; cross-site forms cannot set one and
 *    cross-origin fetch would need a CORS preflight the BFF never grants.
 * Returns an error response, or null when the request may proceed.
 */
export function checkCsrf(
  req: Request,
  appOrigins: string | readonly string[] = serverEnv().appOrigins,
) {
  const allowed = typeof appOrigins === 'string' ? [appOrigins] : appOrigins;
  if (SAFE_METHODS.has(req.method)) return null;
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  if (
    origin === null ||
    !allowed.includes(origin) ||
    (site !== null && site !== 'same-origin') ||
    req.headers.get(CSRF_HEADER) !== '1'
  ) {
    return errorResponse(403, 'CSRF_REJECTED', 'İstek reddedildi');
  }
  return null;
}

const MAX_BODY_BYTES = 64 * 1024;

/** Reads a JSON object body of at most `maxBytes` (64 KB by default); anything else is rejected. */
export async function readJsonBody(
  req: Request,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) {
    return {
      ok: false,
      response: errorResponse(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON bekleniyor'),
    };
  }
  const tooLarge = {
    ok: false as const,
    response: errorResponse(413, 'PAYLOAD_TOO_LARGE', 'İstek gövdesi izin verilen boyutu aşıyor'),
  };
  if (Number(req.headers.get('content-length') ?? 0) > maxBytes) return tooLarge;
  // Counted while reading: a body over the limit is never buffered whole.
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: errorResponse(400, 'BAD_REQUEST', 'İstek gövdesi geçerli JSON değil'),
    };
  }
}

const MAX_RAW_BYTES = 8 * 1024 * 1024;

/** Reads raw bytes of at most 8 MB, counting while reading (Content-Length is not trusted). */
export async function readRawBody(
  req: Request,
): Promise<{ ok: true; raw: Uint8Array<ArrayBuffer> } | { ok: false; response: Response }> {
  if (req.headers.get('content-type') !== 'application/octet-stream') {
    return {
      ok: false,
      response: errorResponse(415, 'UNSUPPORTED_MEDIA_TYPE', 'Dosya bekleniyor'),
    };
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RAW_BYTES) {
      await reader.cancel();
      return {
        ok: false,
        response: errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Dosya en çok 8 MB olabilir'),
      };
    }
    chunks.push(value);
  }
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, raw };
}

/** Relays a backend response: status, JSON body and Retry-After only. */
export async function relay(res: Response): Promise<Response> {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) headers['Retry-After'] = retryAfter;
  if (res.status === 204) return new Response(null, { status: 204, headers });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

const FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'zpl',
  // IMP-02 import error report.
  'text/csv': 'csv',
  // RPT-03 report exports and the EFT-05 invoice export.
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};
const FILE_NAME = /^[A-Za-z0-9-]{1,100}$/;

/**
 * Relays a backend file download (cargo label). Only PDF and plain text pass;
 * the file name is rebuilt from a strict pattern so no backend header value
 * reaches the browser unchecked. Errors are relayed as JSON.
 */
export async function relayFile(res: Response, baseName: string): Promise<Response> {
  if (!res.ok) return relay(res);
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const ext = FILE_TYPES[type];
  if (!ext) return errorResponse(502, 'BAD_GATEWAY', 'Beklenmeyen dosya türü');
  const name = FILE_NAME.test(baseName) ? baseName : 'dosya';
  const body = await res.arrayBuffer();
  return new Response(body, {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type,
      'Content-Disposition': `attachment; filename="${name}.${ext}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
