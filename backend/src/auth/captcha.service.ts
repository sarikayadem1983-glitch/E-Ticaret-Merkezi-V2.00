import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type CaptchaProvider = 'none' | 'turnstile' | 'hcaptcha';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const HCAPTCHA_VERIFY_URL = 'https://api.hcaptcha.com/siteverify';
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_LOGIN_THRESHOLD = 3;

export interface CaptchaServiceOptions {
  provider: CaptchaProvider;
  secretKey: string;
  loginThreshold: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * INF-15: Server-side CAPTCHA verification (Cloudflare Turnstile / hCaptcha).
 * Fail-closed when enabled: missing/invalid tokens return 400; provider outages return 503.
 */
@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);
  private readonly provider: CaptchaProvider;
  private readonly secretKey: string;
  private readonly loginThreshold: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(@Optional() config?: ConfigService, @Optional() opts?: CaptchaServiceOptions) {
    if (opts) {
      this.provider = opts.provider;
      this.secretKey = opts.secretKey;
      this.loginThreshold = opts.loginThreshold;
      this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      this.fetchImpl = opts.fetchImpl ?? fetch;
    } else {
      const raw = (config?.get<string>('CAPTCHA_PROVIDER') ?? 'none').trim().toLowerCase();
      if (raw !== 'none' && raw !== 'turnstile' && raw !== 'hcaptcha') {
        throw new Error(
          `CAPTCHA_PROVIDER desteklenmiyor: ${raw} (geçerli: none, turnstile, hcaptcha)`,
        );
      }
      this.provider = raw;
      this.secretKey = (config?.get<string>('CAPTCHA_SECRET_KEY') ?? '').trim();
      const parsedThreshold = Number.parseInt(
        config?.get<string>('CAPTCHA_LOGIN_THRESHOLD') ?? '',
        10,
      );
      this.loginThreshold =
        Number.isFinite(parsedThreshold) && parsedThreshold >= 1 && parsedThreshold <= 20
          ? parsedThreshold
          : DEFAULT_LOGIN_THRESHOLD;
      this.timeoutMs = DEFAULT_TIMEOUT_MS;
      this.fetchImpl = fetch;
    }

    if (this.provider !== 'none' && this.secretKey.length < 16) {
      throw new Error('CAPTCHA_SECRET_KEY en az 16 karakter olmalı');
    }
  }

  isEnabled(): boolean {
    return this.provider !== 'none';
  }

  getLoginThreshold(): number {
    return this.loginThreshold;
  }

  async verify(token: string | undefined, remoteIp?: string): Promise<void> {
    if (this.provider === 'none') return;

    const trimmed = typeof token === 'string' ? token.trim() : '';
    if (!trimmed) {
      throw new BadRequestException({
        code: 'CAPTCHA_REQUIRED',
        message: 'Güvenlik doğrulaması (CAPTCHA) gerekli.',
      });
    }

    const url = this.provider === 'turnstile' ? TURNSTILE_VERIFY_URL : HCAPTCHA_VERIFY_URL;
    const form = new URLSearchParams();
    form.set('secret', this.secretKey);
    form.set('response', trimmed);
    if (remoteIp) form.set('remoteip', remoteIp);

    let parsed: { success?: unknown };
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`CAPTCHA HTTP ${res.status}`);
      }
      parsed = (await res.json()) as { success?: unknown };
    } catch (error) {
      const name = error instanceof Error ? error.name : 'UNKNOWN';
      this.logger.warn(`CAPTCHA doğrulama servisine ulaşılamadı (${this.provider}, ${name})`);
      throw new ServiceUnavailableException({
        code: 'CAPTCHA_UNAVAILABLE',
        message: 'Güvenlik doğrulama servisine şu anda ulaşılamıyor. Lütfen tekrar deneyin.',
      });
    }

    if (parsed?.success !== true) {
      throw new BadRequestException({
        code: 'CAPTCHA_INVALID',
        message: 'Güvenlik doğrulaması başarısız. Lütfen tekrar deneyin.',
      });
    }
  }
}
