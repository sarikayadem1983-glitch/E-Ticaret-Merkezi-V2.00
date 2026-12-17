import { describe, expect, it } from 'vitest';
import { captchaCspOrigins, isCaptchaError, readCaptchaConfig } from './captcha';

describe('readCaptchaConfig', () => {
  it('is off without a provider or a site key', () => {
    expect(readCaptchaConfig({})).toBeNull();
    expect(readCaptchaConfig({ provider: 'turnstile' })).toBeNull();
    expect(readCaptchaConfig({ siteKey: 'k' })).toBeNull();
    expect(readCaptchaConfig({ provider: 'none', siteKey: 'k' })).toBeNull();
    expect(readCaptchaConfig({ provider: 'recaptcha', siteKey: 'k' })).toBeNull();
  });
  it('reads a supported provider with its key', () => {
    expect(readCaptchaConfig({ provider: ' HCaptcha ', siteKey: ' k ' })).toEqual({
      provider: 'hcaptcha',
      siteKey: 'k',
    });
  });
});

describe('captchaCspOrigins / isCaptchaError', () => {
  it('has no origins without a provider', () => {
    expect(captchaCspOrigins(undefined)).toEqual({ frame: [], connect: [] });
  });
  it('knows the backend codes', () => {
    expect(isCaptchaError('CAPTCHA_REQUIRED')).toBe(true);
    expect(isCaptchaError('CAPTCHA_INVALID')).toBe(true);
    expect(isCaptchaError('CAPTCHA_UNAVAILABLE')).toBe(false);
    expect(isCaptchaError('INVALID_CREDENTIALS')).toBe(false);
  });
});
