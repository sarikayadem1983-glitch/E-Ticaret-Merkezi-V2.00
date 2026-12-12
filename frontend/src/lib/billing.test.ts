import { describe, expect, it } from 'vitest';
import {
  buildCheckoutReturnUrl,
  CHECKOUT_IDEMPOTENCY_TTL_MS,
  clearCheckoutIdempotencyKey,
  formatKurusTry,
  generateCheckoutIdempotencyKey,
  getOrCreateCheckoutIdempotencyKey,
  isSafeCheckoutRedirectUrl,
} from './billing';

describe('billing helpers (SUB-02/SUB-03)', () => {
  it('formats integer kurus to Turkish Lira without float rounding', () => {
    expect(formatKurusTry(49_900)).toBe('499,00 ₺');
    expect(formatKurusTry(99_900)).toBe('999,00 ₺');
    expect(formatKurusTry(249_900)).toBe('2.499,00 ₺');
    expect(formatKurusTry(123_456)).toBe('1.234,56 ₺');
    expect(formatKurusTry(0)).toBe('0,00 ₺');
  });

  it('allows only verified HTTPS iyzico redirect hosts', () => {
    expect(
      isSafeCheckoutRedirectUrl('https://sandbox-cpp.iyzipay.com/checkout?token=abc', 'iyzico'),
    ).toBe(true);
    expect(
      isSafeCheckoutRedirectUrl('https://cpp.iyzipay.com/checkout?token=abc', 'iyzico'),
    ).toBe(true);
    expect(isSafeCheckoutRedirectUrl('https://www.iyzico.com/pay', 'iyzico')).toBe(true);
    expect(isSafeCheckoutRedirectUrl('http://cpp.iyzipay.com/checkout', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://evil-iyzipay.com/phish', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://iyzipay.com.evil.test/x', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://user:pass@cpp.iyzipay.com/pay', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://cpp.iyzipay.com:8443/pay', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('javascript:alert(1)', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://mock-pay.local/session/1', 'mock')).toBe(true);
    expect(isSafeCheckoutRedirectUrl('https://mock-pay.local/session/1', 'iyzico')).toBe(false);
    expect(isSafeCheckoutRedirectUrl('https://cpp.iyzipay.com/pay', 'none')).toBe(false);
  });

  it('builds a valid HTTPS checkout return URL', () => {
    expect(buildCheckoutReturnUrl('https://pazarvision.com.tr')).toBe(
      'https://pazarvision.com.tr/plan?checkout=return',
    );
    expect(buildCheckoutReturnUrl('http://localhost:3000')).toBe(
      'https://pazarvision.com.tr/plan?checkout=return',
    );
  });

  it('generates idempotency keys matching backend regex', () => {
    const k1 = generateCheckoutIdempotencyKey('pro');
    const k2 = generateCheckoutIdempotencyKey('pro');
    expect(k1).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    expect(k2).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    expect(k1).not.toBe(k2);
  });

  it('persists and reuses checkout idempotency key within TTL and resets on expiry or clear', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };
    const t0 = 1_700_000_000_000;
    const first = getOrCreateCheckoutIdempotencyKey('pro', storage, t0);
    const retry = getOrCreateCheckoutIdempotencyKey('pro', storage, t0 + 60_000);
    expect(retry).toBe(first);

    // Different plan gets its own independent key
    const otherPlan = getOrCreateCheckoutIdempotencyKey('business', storage, t0 + 60_000);
    expect(otherPlan).not.toBe(first);

    // Expired TTL mints a fresh key
    const afterTtl = getOrCreateCheckoutIdempotencyKey(
      'pro',
      storage,
      t0 + CHECKOUT_IDEMPOTENCY_TTL_MS + 1,
    );
    expect(afterTtl).not.toBe(first);

    // Explicit clear resets all keys
    clearCheckoutIdempotencyKey(undefined, storage);
    const afterClear = getOrCreateCheckoutIdempotencyKey('business', storage, t0 + 120_000);
    expect(afterClear).not.toBe(otherPlan);
  });
});
