import { captchaCspOrigins, type CaptchaProvider } from './captcha';

export interface BuildCspOptions {
  nonce: string;
  isDev: boolean;
  storageEndpoint?: string;
  /** INF-15: widget origins are added only when a provider is configured. */
  captchaProvider?: CaptchaProvider;
}

/**
 * Generates a 128-bit cryptographically random base64 nonce per request.
 * Uses Web Crypto so it works identically in Edge and Node runtimes.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function parseStorageOrigin(endpoint?: string): string {
  if (!endpoint) return '';
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return ` ${u.origin}`;
  } catch {
    return '';
  }
}

/**
 * INF-16: Builds a per-request nonce-based Content-Security-Policy header.
 * `script-src` omits `'unsafe-inline'` and relies on `'nonce-<value>' 'strict-dynamic'`.
 */
export function buildCspHeader({
  nonce,
  isDev,
  storageEndpoint,
  captchaProvider,
}: BuildCspOptions): string {
  const storage = parseStorageOrigin(storageEndpoint);
  const captcha = captchaCspOrigins(captchaProvider);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storage}`,
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}${captcha.connect.map((o) => ` ${o}`).join('')}`,
    ...(captcha.frame.length ? [`frame-src ${captcha.frame.join(' ')}`] : []),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}
