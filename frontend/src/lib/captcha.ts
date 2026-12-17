/**
 * INF-15 / OPS-07: browser side of the CAPTCHA. Off unless both public variables are set,
 * so a deployment without a provider behaves exactly as before.
 */
export type CaptchaProvider = 'turnstile' | 'hcaptcha';

export interface CaptchaConfig {
  provider: CaptchaProvider;
  siteKey: string;
}

export function readCaptchaConfig(env: {
  provider?: string;
  siteKey?: string;
}): CaptchaConfig | null {
  const provider = (env.provider ?? '').trim().toLowerCase();
  const siteKey = (env.siteKey ?? '').trim();
  if ((provider !== 'turnstile' && provider !== 'hcaptcha') || !siteKey) return null;
  return { provider, siteKey };
}

/** Public build-time values; Next inlines `NEXT_PUBLIC_*`. */
export const captchaConfig: CaptchaConfig | null = readCaptchaConfig({
  provider: process.env.NEXT_PUBLIC_CAPTCHA_PROVIDER,
  siteKey: process.env.NEXT_PUBLIC_CAPTCHA_SITE_KEY,
});

export const CAPTCHA_SCRIPT: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  hcaptcha: 'https://js.hcaptcha.com/1/api.js?render=explicit',
};

/** Origins the page must be allowed to reach for the widget (script, frame, XHR). */
export function captchaCspOrigins(provider: CaptchaProvider | undefined): {
  frame: string[];
  connect: string[];
} {
  if (provider === 'turnstile') {
    return { frame: ['https://challenges.cloudflare.com'], connect: [] };
  }
  if (provider === 'hcaptcha') {
    return {
      frame: ['https://hcaptcha.com', 'https://*.hcaptcha.com'],
      connect: ['https://hcaptcha.com', 'https://*.hcaptcha.com'],
    };
  }
  return { frame: [], connect: [] };
}

/** Codes the backend uses when a CAPTCHA answer is needed or was refused. */
export const isCaptchaError = (code: string) =>
  code === 'CAPTCHA_REQUIRED' || code === 'CAPTCHA_INVALID';
