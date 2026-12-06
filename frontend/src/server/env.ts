import "server-only";

export interface ServerEnv {
  production: boolean;
  backendUrl: URL;
  /** The app's own origin; the only Origin accepted on state-changing requests. */
  appOrigin: string;
  redisUrl: string;
  sessionSecret: string;
}

let cached: ServerEnv | undefined;

const PLACEHOLDER =
  /change[-_ ]?me|changeit|placeholder|example|secret|password|parola|sifre|şifre|<[^>]*>|^x+$|^test|^dev|^local/i;

/** Same rule as backend/src/config/env.validation.ts (INF-13). */
export function weakSecretReason(
  value: string,
  minLength = 32,
): string | undefined {
  if (value.length < minLength) return `en az ${minLength} karakter olmalı`;
  if (PLACEHOLDER.test(value)) return "örnek/yer tutucu değer içeriyor";
  if (new Set(value).size < 10) return "çok az farklı karakter içeriyor";
  return undefined;
}

/** Test hook: the next serverEnv() call reads process.env again. */
export function resetServerEnvForTests(): void {
  cached = undefined;
}

/** Read and validated once. Invalid configuration stops requests with a clear error. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const production = process.env.NODE_ENV === "production";

  const sessionSecret = process.env.SESSION_SECRET ?? "";
  if (sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET en az 32 karakter olmalı");
  }
  // INF-13: production refuses template values and a Redis without a password.
  if (production) {
    const weak = weakSecretReason(sessionSecret);
    if (weak) throw new Error(`SESSION_SECRET zayıf: ${weak}`);
    if (!process.env.REDIS_URL) {
      throw new Error("REDIS_URL production ortamında zorunlu");
    }
    const redisPassword = decodeURIComponent(
      new URL(process.env.REDIS_URL).password,
    );
    const weakRedis = weakSecretReason(redisPassword, 16);
    if (weakRedis)
      throw new Error(`REDIS_URL şifresi zayıf veya yok: ${weakRedis}`);
  }

  const backendUrl = new URL(
    process.env.BACKEND_URL ?? "http://127.0.0.1:4000",
  );
  const appOrigin = new URL(process.env.APP_ORIGIN ?? "http://localhost:3000")
    .origin;
  if (production && !appOrigin.startsWith("https://")) {
    throw new Error("Production'da APP_ORIGIN https olmalı");
  }

  cached = {
    production,
    backendUrl,
    appOrigin,
    redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
    sessionSecret,
  };
  return cached;
}
