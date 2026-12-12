import { createHash } from 'node:crypto';
import {
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const DEFAULT_TIMEOUT_MS = 3_000;

export interface PasswordBreachOptions {
  enabled: boolean;
  failOpen: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Computes uppercase SHA-1 split into 5-char k-anonymity prefix and 35-char suffix.
 * Only the 5-char prefix ever leaves the process; the password and full hash stay local.
 */
export function sha1KAnonymitySplit(password: string): { prefix: string; suffix: string } {
  const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  return { prefix: digest.slice(0, 5), suffix: digest.slice(5) };
}

/** Parses HIBP range API text (`SUFFIX:COUNT\r\n`) and returns breach count for `suffix`. */
export function findBreachCount(rangeBody: string, suffix: string): number {
  const target = suffix.toUpperCase();
  for (const rawLine of rangeBody.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    if (line.slice(0, sep).toUpperCase() === target) {
      const count = Number.parseInt(line.slice(sep + 1).trim(), 10);
      return Number.isFinite(count) && count > 0 ? count : 0;
    }
  }
  return 0;
}

/**
 * INF-15: Checks candidate passwords against Have I Been Pwned (HIBP) Pwned Passwords
 * using the k-anonymity range API with response padding (`Add-Padding: true`).
 */
@Injectable()
export class PasswordBreachService {
  private readonly logger = new Logger(PasswordBreachService.name);
  private readonly enabled: boolean;
  private readonly failOpen: boolean;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(@Optional() config?: ConfigService, @Optional() opts?: PasswordBreachOptions) {
    if (opts) {
      this.enabled = opts.enabled;
      this.failOpen = opts.failOpen;
      this.timeoutMs = opts.timeoutMs;
      this.fetchImpl = opts.fetchImpl ?? fetch;
    } else {
      const rawEnabled = (config?.get<string>('HIBP_CHECK_ENABLED') ?? 'false').trim().toLowerCase();
      this.enabled = rawEnabled === 'true' || rawEnabled === '1';
      const rawFailOpen = (config?.get<string>('HIBP_FAIL_OPEN') ?? 'true').trim().toLowerCase();
      this.failOpen = rawFailOpen !== 'false' && rawFailOpen !== '0';
      const parsedTimeout = Number.parseInt(config?.get<string>('HIBP_TIMEOUT_MS') ?? '', 10);
      this.timeoutMs =
        Number.isFinite(parsedTimeout) && parsedTimeout >= 500 && parsedTimeout <= 15_000
          ? parsedTimeout
          : DEFAULT_TIMEOUT_MS;
      this.fetchImpl = fetch;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async assertNotCompromised(password: string): Promise<void> {
    if (!this.enabled) return;

    const { prefix, suffix } = sha1KAnonymitySplit(password);
    let body: string;
    try {
      const res = await this.fetchImpl(`${HIBP_RANGE_URL}${prefix}`, {
        method: 'GET',
        headers: {
          'Add-Padding': 'true',
          'User-Agent': 'E-Ticaret-Merkezi-V2-SecurityCheck',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HIBP HTTP ${res.status}`);
      }
      body = await res.text();
    } catch (error) {
      const code = error instanceof Error ? error.name : 'UNKNOWN';
      this.logger.warn(`HIBP k-anonymity kontrolüne ulaşılamadı (${code})`);
      if (this.failOpen) return;
      throw new ServiceUnavailableException({
        code: 'PASSWORD_CHECK_UNAVAILABLE',
        message: 'Şifre güvenlik kontrolü şu anda yapılamıyor. Lütfen tekrar deneyin.',
      });
    }

    const breachCount = findBreachCount(body, suffix);
    if (breachCount > 0) {
      throw new UnprocessableEntityException({
        code: 'PASSWORD_COMPROMISED',
        message:
          'Bu şifre bilinen veri sızıntılarında yer alıyor. Lütfen daha güçlü ve benzersiz bir şifre seçin.',
      });
    }
  }
}
