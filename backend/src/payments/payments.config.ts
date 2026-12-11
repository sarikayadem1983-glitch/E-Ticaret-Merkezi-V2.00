import { IYZICO_PROD_URL, IYZICO_SANDBOX_URL } from './iyzico-payment.provider.js';

/**
 * SUB-02: which payment provider runs (`none`, `mock`, or `iyzico`).
 * Fail-closed outside development/test: `mock` is refused, and `iyzico` refuses sandbox
 * (requiring explicit `IYZICO_BASE_URL=https://api.iyzipay.com`).
 */
export type PaymentsConfig =
  | { provider: 'none'; webhookSecret: null }
  | { provider: 'mock'; webhookSecret: string }
  | {
      provider: 'iyzico';
      webhookSecret: string;
      apiKey: string;
      secretKey: string;
      baseUrl: string;
    };

export function loadPaymentsConfig(env: NodeJS.ProcessEnv): PaymentsConfig {
  const provider = (env.PAYMENT_PROVIDER ?? 'none').trim();
  if (provider === 'none') return { provider: 'none', webhookSecret: null };

  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  const isDevOrTest = nodeEnv === 'development' || nodeEnv === 'test';

  if (provider === 'mock') {
    if (!isDevOrTest) {
      throw new Error(
        'PAYMENT_PROVIDER=mock üretimde kullanılamaz (NODE_ENV development/test olmalı)',
      );
    }
    const secret = env.PAYMENT_WEBHOOK_SECRET ?? '';
    if (secret.length < 32) {
      throw new Error('PAYMENT_WEBHOOK_SECRET en az 32 karakter olmalı');
    }
    return { provider: 'mock', webhookSecret: secret };
  }

  if (provider === 'iyzico') {
    const apiKey = (env.IYZICO_API_KEY ?? '').trim();
    const secretKey = (env.IYZICO_SECRET_KEY ?? '').trim();
    // iyzico signs v3 webhooks with merchant secretKey; optional override allowed if explicitly set.
    const webhookSecret = (env.PAYMENT_WEBHOOK_SECRET ?? '').trim() || secretKey;
    const rawBaseUrl = (env.IYZICO_BASE_URL ?? '').trim();
    const baseUrl = rawBaseUrl || (isDevOrTest ? IYZICO_SANDBOX_URL : '');

    if (apiKey.length < 16) {
      throw new Error('IYZICO_API_KEY en az 16 karakter olmalı');
    }
    if (secretKey.length < 16) {
      throw new Error('IYZICO_SECRET_KEY en az 16 karakter olmalı');
    }
    if (webhookSecret.length < 16) {
      throw new Error('iyzico webhook imzalama anahtarı en az 16 karakter olmalı');
    }
    if (baseUrl !== IYZICO_SANDBOX_URL && baseUrl !== IYZICO_PROD_URL) {
      throw new Error(
        `IYZICO_BASE_URL geçersiz (yalnızca ${IYZICO_SANDBOX_URL} veya ${IYZICO_PROD_URL})`,
      );
    }
    if (!isDevOrTest && baseUrl === IYZICO_SANDBOX_URL) {
      throw new Error('Üretim/staging ortamında IYZICO_BASE_URL sandbox olamaz');
    }
    return { provider: 'iyzico', webhookSecret, apiKey, secretKey, baseUrl };
  }

  throw new Error(
    `PAYMENT_PROVIDER desteklenmiyor: ${provider} (geçerli: none, mock, iyzico)`,
  );
}
