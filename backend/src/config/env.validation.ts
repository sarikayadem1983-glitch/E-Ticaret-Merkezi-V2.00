/**
 * INF-13: one startup check of the environment. Problems are collected and reported together;
 * values are never echoed (they may be secrets). Module-specific parsers (security, mail,
 * storage, channel keys) still validate their own settings; this adds what no module owned:
 * connection URLs, boolean flags and, in production, weak or placeholder secrets.
 */
import { Injectable, OnModuleInit } from '@nestjs/common';

type Env = Record<string, string | undefined>;

export class EnvValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Ortam yapılandırması geçersiz:\n- ${problems.join('\n- ')}`);
  }
}

const PLACEHOLDER =
  /change[-_ ]?me|changeit|placeholder|example|secret|password|parola|sifre|şifre|<[^>]*>|^x+$|^test|^dev|^local/i;
export const MIN_SECRET_LENGTH = 32;

/**
 * A production secret must be long, not a template value and not trivially repetitive.
 * Returns the reason it is weak, or undefined. Best-effort guard, not a strength guarantee:
 * generate secrets with deploy/generate-secrets.mjs. Keep in sync with frontend/src/server/env.ts
 * and the copy in deploy/generate-secrets.mjs.
 */
export function weakSecretReason(
  value: string,
  minLength = MIN_SECRET_LENGTH,
): string | undefined {
  if (value.length < minLength) return `en az ${minLength} karakter olmalı`;
  if (PLACEHOLDER.test(value)) return 'örnek/yer tutucu değer içeriyor';
  if (new Set(value).size < 10) return 'çok az farklı karakter içeriyor';
  return undefined;
}

const BOOLEAN_FLAGS = [
  'SYNC_LIVE_CALLS',
  'EINVOICE_LIVE_CALLS',
  'EINVOICE_LIVE_CANCEL',
  'EINVOICE_LIVE_CREDIT_NOTE',
  'QUEUE_WORKERS',
  'ENFORCE_HTTPS',
];

/** Decoded URL password; a malformed %-sequence counts as no password. */
function urlPassword(url: URL): string {
  try {
    return decodeURIComponent(url.password);
  } catch {
    return '';
  }
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

export function validateEnv<T extends Env>(env: T): T {
  const problems: string[] = [];
  const production = env.NODE_ENV === 'production';

  if (
    env.NODE_ENV &&
    !['development', 'test', 'production'].includes(env.NODE_ENV)
  ) {
    problems.push('NODE_ENV development, test veya production olmalı');
  }

  const jwt = env.JWT_ACCESS_SECRET ?? '';
  if (jwt.length < MIN_SECRET_LENGTH) {
    problems.push(
      `JWT_ACCESS_SECRET en az ${MIN_SECRET_LENGTH} karakter olmalı`,
    );
  } else if (production) {
    const reason = weakSecretReason(jwt);
    if (reason) problems.push(`JWT_ACCESS_SECRET zayıf: ${reason}`);
  }
  if (production && env.SESSION_SECRET && env.SESSION_SECRET === jwt) {
    problems.push('SESSION_SECRET ve JWT_ACCESS_SECRET aynı olamaz');
  }

  const db = env.DATABASE_URL ? parseUrl(env.DATABASE_URL) : undefined;
  if (!env.DATABASE_URL) {
    problems.push('DATABASE_URL gerekli');
  } else if (!db || !['postgres:', 'postgresql:'].includes(db.protocol)) {
    problems.push('DATABASE_URL geçerli bir postgresql:// adresi olmalı');
  } else if (production) {
    let user = db.username;
    try {
      user = decodeURIComponent(db.username);
    } catch {
      problems.push('DATABASE_URL kullanıcı adı geçersiz kodlanmış');
    }
    if (['postgres', 'tm_migrator'].includes(user)) {
      problems.push('DATABASE_URL uygulama rolüyle (tm_app) bağlanmalı');
    }
    const reason = weakSecretReason(urlPassword(db), 16);
    if (reason) problems.push(`DATABASE_URL şifresi zayıf: ${reason}`);
  }

  if (env.REDIS_URL) {
    const redis = parseUrl(env.REDIS_URL);
    if (!redis || !['redis:', 'rediss:'].includes(redis.protocol)) {
      problems.push(
        'REDIS_URL geçerli bir redis:// veya rediss:// adresi olmalı',
      );
    } else if (production) {
      const reason = weakSecretReason(urlPassword(redis), 16);
      if (reason) problems.push(`REDIS_URL şifresi zayıf veya yok: ${reason}`);
    }
  } else if (production) {
    problems.push('REDIS_URL production ortamında zorunlu');
  }

  // INT-TY-01b-2: a guessable key would let anyone sign image addresses.
  if (production && env.LISTING_IMAGE_SECRET) {
    const reason = weakSecretReason(String(env.LISTING_IMAGE_SECRET));
    if (reason) problems.push(`LISTING_IMAGE_SECRET zayıf: ${reason}`);
  }

  // INT-04: a guessable secret would let anyone forge webhook keys.
  if (production && env.WEBHOOK_SECRET) {
    const reason = weakSecretReason(String(env.WEBHOOK_SECRET));
    if (reason) problems.push(`WEBHOOK_SECRET zayıf: ${reason}`);
  }

  for (const name of BOOLEAN_FLAGS) {
    const value = env[name];
    if (
      value !== undefined &&
      value !== '' &&
      !['true', 'false'].includes(value)
    ) {
      problems.push(`${name} true/false olmalı`);
    }
  }
  if (production && !['true', 'false'].includes(env.SYNC_LIVE_CALLS ?? '')) {
    problems.push(
      'SYNC_LIVE_CALLS production ortamında açıkça true/false verilmeli',
    );
  }

  if (production && env.STORAGE_BUCKET) {
    const reason = weakSecretReason(env.STORAGE_SECRET_KEY ?? '', 20);
    if (reason) problems.push(`STORAGE_SECRET_KEY zayıf veya yok: ${reason}`);
  }
  if (
    production &&
    (env.MAIL_TRANSPORT || 'smtp') === 'smtp' &&
    env.SMTP_USER
  ) {
    const reason = weakSecretReason(env.SMTP_PASSWORD ?? '', 12);
    if (reason) problems.push(`SMTP_PASSWORD zayıf veya yok: ${reason}`);
  }

  // User and operator 2FA secrets are encrypted with it; without it every 2FA
  // call fails at run time, so production refuses to start instead.
  if (production) {
    const reason = weakSecretReason(env.TOTP_ENCRYPTION_KEY ?? '');
    if (reason) problems.push(`TOTP_ENCRYPTION_KEY zayıf veya yok: ${reason}`);
  }

  if (production && env.PLATFORM_JWT_SECRET) {
    const reason = weakSecretReason(env.PLATFORM_JWT_SECRET);
    if (reason) problems.push(`PLATFORM_JWT_SECRET zayıf: ${reason}`);
    if (env.TOTP_ENCRYPTION_KEY === env.PLATFORM_JWT_SECRET) {
      problems.push('TOTP_ENCRYPTION_KEY ve PLATFORM_JWT_SECRET aynı olamaz');
    }
  }

  if (problems.length > 0) throw new EnvValidationError(problems);
  return env;
}

/**
 * Runs on every app start against the live process.env (ConfigModule has already loaded .env
 * into it). Not ConfigModule's `validate`: that caches the first result, so later env changes
 * (tests, reloads) would be invisible to ConfigService.
 */
@Injectable()
export class EnvValidationCheck implements OnModuleInit {
  onModuleInit(): void {
    validateEnv(process.env);
  }
}
