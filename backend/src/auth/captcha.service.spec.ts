import { vi } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  CaptchaService,
  HCAPTCHA_VERIFY_URL,
  TURNSTILE_VERIFY_URL,
} from './captcha.service.js';

describe('CaptchaService (INF-15)', () => {
  it('allows requests when provider=none without calling fetch', async () => {
    const fetchMock = vi.fn();
    const svc = new CaptchaService(undefined, {
      provider: 'none',
      secretKey: '',
      loginThreshold: 3,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(svc.isEnabled()).toBe(false);
    await expect(svc.verify(undefined, '1.2.3.4')).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses short secret key at construction when enabled', () => {
    expect(
      () =>
        new CaptchaService(undefined, {
          provider: 'turnstile',
          secretKey: 'short',
          loginThreshold: 3,
        }),
    ).toThrow(/CAPTCHA_SECRET_KEY/);
  });

  it('rejects missing token with 400 CAPTCHA_REQUIRED', async () => {
    const svc = new CaptchaService(undefined, {
      provider: 'turnstile',
      secretKey: 'turnstile-secret-key-123456',
      loginThreshold: 3,
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    await expect(svc.verify('', '1.2.3.4')).rejects.toThrow(BadRequestException);
  });

  it('verifies Turnstile token and accepts success=true', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    const svc = new CaptchaService(undefined, {
      provider: 'turnstile',
      secretKey: 'turnstile-secret-key-123456',
      loginThreshold: 3,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.verify('valid-token-xyz', '203.0.113.5')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(TURNSTILE_VERIFY_URL);
    expect(String(init.body)).toContain('response=valid-token-xyz');
    expect(String(init.body)).toContain('remoteip=203.0.113.5');
  });

  it('verifies hCaptcha and rejects success=false with 400 CAPTCHA_INVALID', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: false }),
    });
    const svc = new CaptchaService(undefined, {
      provider: 'hcaptcha',
      secretKey: 'hcaptcha-secret-key-123456',
      loginThreshold: 3,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.verify('bad-token')).rejects.toThrow(BadRequestException);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(HCAPTCHA_VERIFY_URL);
  });

  it('fails closed with 503 CAPTCHA_UNAVAILABLE on provider outage', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('timeout'));
    const svc = new CaptchaService(undefined, {
      provider: 'turnstile',
      secretKey: 'turnstile-secret-key-123456',
      loginThreshold: 3,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(svc.verify('some-token')).rejects.toThrow(ServiceUnavailableException);
  });
});
