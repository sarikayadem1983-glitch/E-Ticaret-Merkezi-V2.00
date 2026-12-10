import 'server-only';

export interface ServerEnv {
  production: boolean;
  backendUrl: URL;
  /** The app's own origin; the only Origin accepted on state-changing requests. */
  appOrigin: string;
  /**
   * Every Origin accepted on state-changing requests: APP_ORIGIN plus APP_EXTRA_ORIGINS
   * (FKC-03: the FaturaKes host serves the same app). Exact origins only.
   */
  appOrigins: string[];
  redisUrl: string;
  sessionSecret: string;
}

let cached: ServerEnv | undefined;

// Keep in sync with backend/src/config/env.validation.ts (INF-13).
const PLACEHOLDER =
  /change[-_ ]?me|changeit|placeholder|example|secret|password|parola|sifre|şifre|<[^>]*>|^x+$|^test|^dev|^local/i;

/** Best-effort guard against template and trivially weak values; not a strength guarantee. */
export function weakSecretReason(value: string, minLength = 32): string | undefined {
  if (value.length < minLength) return `en az ${minLength} karakter olmalı`;
  if (PLACEHOLDER.test(value)) return 'örnek/yer tutucu değer içeriyor';
  if (new Set(value).size < 10) return 'çok az farklı karakter içeriyor';
  return undefined;
}

/** Parses without letting the value (it may hold a password) reach an error message. */
function parseUrl(name: string, value: string, protocols: string[]): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} geçerli bir URL olmalı`);
  }
  if (!protocols.includes(url.protocol)) {
    throw new Error(`${name} şu şemalardan biri olmalı: ${protocols.join(', ')}`);
  }
  return url;
}

function urlPassword(url: URL): string {
  try {
    return decodeURIComponent(url.password);
  } catch {
    return '';
  }
}

/** Read and validated once. Invalid configuration stops requests with a clear error. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const production = process.env.NODE_ENV === 'production';

  const sessionSecret = process.env.SESSION_SECRET ?? '';
  if (sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET en az 32 karakter olmalı');
  }
  // INF-13: production refuses template values and a Redis without a password.
  if (production) {
    const weak = weakSecretReason(sessionSecret);
    if (weak) throw new Error(`SESSION_SECRET zayıf: ${weak}`);
    if (!process.env.REDIS_URL) throw new Error('REDIS_URL production ortamında zorunlu');
    const redis = parseUrl('REDIS_URL', process.env.REDIS_URL, ['redis:', 'rediss:']);
    const weakRedis = weakSecretReason(urlPassword(redis), 16);
    if (weakRedis) throw new Error(`REDIS_URL şifresi zayıf veya yok: ${weakRedis}`);
  }

  const backendUrl = parseUrl('BACKEND_URL', process.env.BACKEND_URL ?? 'http://127.0.0.1:4000', ['http:', 'https:']);
  const appOrigin = parseUrl('APP_ORIGIN', process.env.APP_ORIGIN ?? 'http://localhost:3000', ['http:', 'https:']).origin;
  if (production && !appOrigin.startsWith('https://')) {
    throw new Error("Production'da APP_ORIGIN https olmalı");
  }
  const appOrigins = [appOrigin];
  for (const raw of (process.env.APP_EXTRA_ORIGINS ?? '').split(',')) {
    const value = raw.trim();
    if (value === '') continue;
    const url = parseUrl('APP_EXTRA_ORIGINS', value, ['http:', 'https:']);
    // Origins only: a path, query or credentials would mean a mistyped value.
    if (url.origin !== value.replace(/\/$/, '')) {
      throw new Error('APP_EXTRA_ORIGINS yalnızca origin içermeli (şema://host[:port])');
    }
    if (production && url.protocol !== 'https:') {
      throw new Error("Production'da APP_EXTRA_ORIGINS https olmalı");
    }
    if (!appOrigins.includes(url.origin)) appOrigins.push(url.origin);
  }

  cached = {
    production,
    backendUrl,
    appOrigin,
    appOrigins,
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    sessionSecret,
  };
  return cached;
}

/** Test hook: the next serverEnv() call reads process.env again. */
export function resetServerEnvForTests(): void {
  cached = undefined;
}
