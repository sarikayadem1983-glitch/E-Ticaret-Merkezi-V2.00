/**
 * INF-13: one startup check of the environment. Problems are collected and reported together;
 * values are never echoed (they may be secrets). Module-specific parsers (security, mail,
 * storage, channel keys) still validate their own settings; this adds what no module owned:
 * connection URLs, boolean flags and, in production, weak or placeholder secrets.
 */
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
 * Returns the reason it is weak, or undefined.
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

const BOOLEAN_FLAGS = ['SYNC_LIVE_CALLS', 'QUEUE_WORKERS', 'ENFORCE_HTTPS'];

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
    const user = decodeURIComponent(db.username);
    if (['postgres', 'tm_migrator'].includes(user)) {
      problems.push('DATABASE_URL uygulama rolüyle (tm_app) bağlanmalı');
    }
    const reason = weakSecretReason(decodeURIComponent(db.password), 16);
    if (reason) problems.push(`DATABASE_URL şifresi zayıf: ${reason}`);
  }

  if (env.REDIS_URL) {
    const redis = parseUrl(env.REDIS_URL);
    if (!redis || !['redis:', 'rediss:'].includes(redis.protocol)) {
      problems.push(
        'REDIS_URL geçerli bir redis:// veya rediss:// adresi olmalı',
      );
    } else if (production) {
      const reason = weakSecretReason(decodeURIComponent(redis.password), 16);
      if (reason) problems.push(`REDIS_URL şifresi zayıf veya yok: ${reason}`);
    }
  } else if (production) {
    problems.push('REDIS_URL production ortamında zorunlu');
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

  if (problems.length > 0) throw new EnvValidationError(problems);
  return env;
}
