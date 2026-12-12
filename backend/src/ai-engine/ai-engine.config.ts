import { isIP } from 'node:net';
import type { AiProviderCode } from './ai-engine.types.js';

export const DEFAULT_AI_MONTHLY_LIMIT = 100;
export const DEFAULT_AI_TIMEOUT_MS = 15_000;
export const MIN_AI_TIMEOUT_MS = 1_000;
export const MAX_AI_TIMEOUT_MS = 60_000;
export const DEFAULT_AI_MAX_OUTPUT_TOKENS = 1024;
export const MIN_AI_MAX_OUTPUT_TOKENS = 64;
export const MAX_AI_MAX_OUTPUT_TOKENS = 4096;

export type AiEngineConfig =
  | {
      provider: 'rule';
      monthlyRequestLimit: number;
      timeoutMs: number;
    }
  | {
      provider: 'openai-compatible';
      monthlyRequestLimit: number;
      timeoutMs: number;
      maxOutputTokens: number;
      apiKey: string;
      model: string;
      baseUrl: string;
    };

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or normalized ::ffff:7f00:1)
  if (lower.startsWith('::ffff:')) return true;
  // ULA fc00::/7, link-local fe80::/10, multicast ff00::/8
  if (
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('ff')
  ) {
    return true;
  }
  return false;
}

function assertSafeHttpsBaseUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('AI_API_BASE_URL geçerli bir HTTPS URL olmalıdır');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('AI_API_BASE_URL yalnızca https:// protokolünü destekler');
  }
  if (parsed.username || parsed.password) {
    throw new Error('AI_API_BASE_URL kimlik bilgisi içeremez');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('AI_API_BASE_URL sorgu veya hash içeremez');
  }

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');

  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('AI_API_BASE_URL yerel veya özel ağ adresine işaret edemez');
  }

  const ipVersion = isIP(host);
  if (
    (ipVersion === 4 && isPrivateOrReservedIpv4(host)) ||
    (ipVersion === 6 && isPrivateOrReservedIpv6(host))
  ) {
    throw new Error('AI_API_BASE_URL yerel veya özel ağ adresine işaret edemez');
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function parseMonthlyRequestLimit(raw?: string): number {
  const parsed = raw ? Number.parseInt(raw.trim(), 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_AI_MONTHLY_LIMIT;
}

export function loadAiEngineConfig(env: NodeJS.ProcessEnv): AiEngineConfig {
  const provider = ((env.AI_PROVIDER ?? 'rule').trim() ||
    'rule') as AiProviderCode;
  const monthlyRequestLimit = parseMonthlyRequestLimit(
    env.AI_MONTHLY_REQUEST_LIMIT,
  );
  const rawTimeout = env.AI_REQUEST_TIMEOUT_MS
    ? Number.parseInt(env.AI_REQUEST_TIMEOUT_MS.trim(), 10)
    : DEFAULT_AI_TIMEOUT_MS;
  const timeoutMs =
    Number.isFinite(rawTimeout) &&
    rawTimeout >= MIN_AI_TIMEOUT_MS &&
    rawTimeout <= MAX_AI_TIMEOUT_MS
      ? rawTimeout
      : DEFAULT_AI_TIMEOUT_MS;

  if (provider === 'rule') {
    return { provider: 'rule', monthlyRequestLimit, timeoutMs };
  }

  if (provider === 'openai-compatible') {
    const apiKey = (env.AI_API_KEY ?? '').trim();
    const model = (env.AI_MODEL ?? '').trim();
    const rawBaseUrl =
      (env.AI_API_BASE_URL ?? '').trim() || 'https://api.openai.com/v1';
    const rawMaxTokens = env.AI_MAX_OUTPUT_TOKENS
      ? Number.parseInt(env.AI_MAX_OUTPUT_TOKENS.trim(), 10)
      : DEFAULT_AI_MAX_OUTPUT_TOKENS;
    const maxOutputTokens =
      Number.isFinite(rawMaxTokens) &&
      rawMaxTokens >= MIN_AI_MAX_OUTPUT_TOKENS &&
      rawMaxTokens <= MAX_AI_MAX_OUTPUT_TOKENS
        ? rawMaxTokens
        : DEFAULT_AI_MAX_OUTPUT_TOKENS;

    if (apiKey.length < 16) {
      throw new Error('AI_API_KEY en az 16 karakter olmalıdır');
    }
    if (!model) {
      throw new Error('AI_MODEL zorunludur');
    }
    const baseUrl = assertSafeHttpsBaseUrl(rawBaseUrl);
    return {
      provider: 'openai-compatible',
      monthlyRequestLimit,
      timeoutMs,
      maxOutputTokens,
      apiKey,
      model,
      baseUrl,
    };
  }

  throw new Error(
    `AI_PROVIDER desteklenmiyor: ${String(provider)} (geçerli: rule, openai-compatible)`,
  );
}
