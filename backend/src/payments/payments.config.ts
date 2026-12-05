/**
 * SUB-02: which payment provider runs. Only `mock` exists until a real
 * provider is chosen; `mock` is refused in production so a deployment can
 * never "accept" payments that did not happen.
 */
export interface PaymentsConfig {
  provider: 'mock' | 'none';
  webhookSecret: string | null;
}

export function loadPaymentsConfig(env: NodeJS.ProcessEnv): PaymentsConfig {
  const provider = (env.PAYMENT_PROVIDER ?? 'none').trim();
  if (provider === 'none') return { provider: 'none', webhookSecret: null };
  if (provider !== 'mock') {
    throw new Error(
      `PAYMENT_PROVIDER desteklenmiyor: ${provider} (geçerli: none, mock)`,
    );
  }
  // Fail closed: mock only where NODE_ENV says development or test.
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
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
