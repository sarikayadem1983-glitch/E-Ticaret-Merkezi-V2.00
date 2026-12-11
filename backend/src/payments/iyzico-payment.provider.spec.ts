import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  IYZICO_PROD_URL,
  IYZICO_SANDBOX_URL,
  IYZICO_SIGNATURE_HEADER,
  IYZICO_WEBHOOK_TOLERANCE_MS,
  IyzicoPaymentProvider,
  kurusToTryString,
  signIyzicoWebhookV3,
  tryAmountToKurus,
} from './iyzico-payment.provider.js';
import type { CheckoutInput } from './payment-provider.js';
import { loadPaymentsConfig } from './payments.config.js';

const API_KEY = 'sandbox-iyzico-api-key-123456';
const SECRET_KEY = 'sandbox-iyzico-secret-key-123456';

const sampleInput = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  tenantId: 'tenant-1',
  planCode: 'pro',
  amountKurus: 99_950,
  currency: 'TRY',
  customer: { email: 'sahip@magaza.test', name: 'Ayşe Yılmaz' },
  idempotencyKey: 'idem-00000001',
  returnUrl: 'https://panel.pazarvision.com.tr/plan',
  ...over,
});

function mockFetch(handler: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn: typeof fetch = async (input, init = {}) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    const out = handler(url, init);
    return new Response(JSON.stringify(out.body), {
      status: out.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fn, calls };
}

describe('IyzicoPaymentProvider (SUB-02)', () => {
  it('converts integer kuruş <-> TRY strings without floating point errors or silent rounding', () => {
    expect(kurusToTryString(1)).toBe('0.01');
    expect(kurusToTryString(99_950)).toBe('999.50');
    expect(kurusToTryString(100_000)).toBe('1000.00');
    expect(() => kurusToTryString(0)).toThrow('INVALID_INPUT');
    expect(() => kurusToTryString(10.5)).toThrow('INVALID_INPUT');

    expect(tryAmountToKurus('999.50')).toBe(99_950);
    expect(tryAmountToKurus('999.5000')).toBe(99_950);
    expect(tryAmountToKurus('999.5')).toBe(99_950);
    expect(tryAmountToKurus('1000')).toBe(100_000);
    expect(tryAmountToKurus('999.505')).toBeNull();
    expect(tryAmountToKurus(999.505)).toBeNull();
    expect(tryAmountToKurus('0.00')).toBeNull();
    expect(tryAmountToKurus('-10.00')).toBeNull();
    expect(tryAmountToKurus('abc')).toBeNull();
  });

  it('signs IYZWSv2 request, binds basketId to tenantId, and rejects untrusted/prod-sandbox redirect URLs', async () => {
    const fixedRnd = '1700000000000abcd';
    const { fn, calls } = mockFetch(() => ({
      status: 200,
      body: {
        status: 'success',
        token: 'iyz_tok_1234567890abcdef',
        paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=iyz_tok_1234567890abcdef',
      },
    }));

    const provider = new IyzicoPaymentProvider({
      apiKey: API_KEY,
      secretKey: SECRET_KEY,
      baseUrl: IYZICO_SANDBOX_URL,
      fetchImpl: fn,
      randomKey: () => fixedRnd,
    });

    const session = await provider.createCheckout(sampleInput());
    expect(session).toEqual({
      sessionId: 'iyz_tok_1234567890abcdef',
      redirectUrl: 'https://sandbox-cpp.iyzipay.com/?token=iyz_tok_1234567890abcdef',
      status: 'pending',
    });

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call.url).toBe(`${IYZICO_SANDBOX_URL}/payment/iyzipos/checkoutform/initialize/auth/ecom`);
    const headers = call.init.headers as Record<string, string>;
    expect(headers['x-iyzi-rnd']).toBe(fixedRnd);
    const bodyStr = typeof call.init.body === 'string' ? call.init.body : '';
    const sentBody = JSON.parse(bodyStr) as { basketId: string; buyer: { ip: string } };
    expect(sentBody.basketId).toBe('tenant-1:pro');
    expect(sentBody.buyer.ip).toBeTruthy();

    const decoded = Buffer.from(headers.Authorization.slice(8), 'base64').toString('utf8');
    const expectedSig = createHmac('sha256', SECRET_KEY)
      .update(`${fixedRnd}/payment/iyzipos/checkoutform/initialize/auth/ecom${bodyStr}`, 'utf8')
      .digest('hex');
    expect(decoded).toBe(`apiKey:${API_KEY}&randomKey:${fixedRnd}&signature:${expectedSig}`);

    // Disallow ':' in tenantId to prevent prefix collisions
    await expect(provider.createCheckout(sampleInput({ tenantId: 'tenant:evil' }))).rejects.toThrow(
      'INVALID_INPUT',
    );

    // Open-redirect protection: non-iyzico, credentials-in-URL, custom port, or sandbox-in-prod rejected
    for (const badUrl of [
      'https://evil.example.com/phish',
      'https://user:pass@cpp.iyzipay.com/?token=1',
      'https://cpp.iyzipay.com:8443/?token=1',
      'https://sandbox-cpp.iyzipay.com/?token=1',
    ]) {
      const badMock = mockFetch(() => ({
        status: 200,
        body: { status: 'success', token: 'iyz_tok_1234567890abcdef', paymentPageUrl: badUrl },
      }));
      const prodProvider = new IyzicoPaymentProvider({
        apiKey: API_KEY,
        secretKey: SECRET_KEY,
        baseUrl: IYZICO_PROD_URL,
        fetchImpl: badMock.fn,
      });
      await expect(prodProvider.createCheckout(sampleInput())).rejects.toThrow(
        'PROVIDER_UNAVAILABLE',
      );
    }
  });

  it('enforces tenant isolation on getPayment via immutable basketId even when conversationId is echoed', async () => {
    // Realistic iyzico mock: echoes back the lookup request's conversationId,
    // while keeping the original checkout's immutable basketId.
    const { fn } = mockFetch((_url, init) => {
      const reqBody = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
        conversationId?: string;
      };
      return {
        status: 200,
        body: {
          status: 'success',
          conversationId: reqBody.conversationId,
          basketId: 'tenant-1:pro',
          paymentStatus: 'SUCCESS',
          paidPrice: '999.50',
          paymentId: '12345678',
        },
      };
    });
    const provider = new IyzicoPaymentProvider({
      apiKey: API_KEY,
      secretKey: SECRET_KEY,
      baseUrl: IYZICO_SANDBOX_URL,
      fetchImpl: fn,
    });

    const ok = await provider.getPayment('tenant-1', 'iyz_tok_1234567890abcdef');
    expect(ok).toEqual({
      sessionId: 'iyz_tok_1234567890abcdef',
      status: 'succeeded',
      amountKurus: 99_950,
      providerPaymentId: '12345678',
    });

    // Foreign tenant must get NOT_FOUND even though conversationId is echoed.
    await expect(provider.getPayment('tenant-2', 'iyz_tok_1234567890abcdef')).rejects.toThrow(
      'NOT_FOUND',
    );
    await expect(provider.getPayment('tenant:1', 'iyz_tok_1234567890abcdef')).rejects.toThrow(
      'NOT_FOUND',
    );
    await expect(provider.getPayment('tenant-1', 'bad')).rejects.toThrow('NOT_FOUND');
  });

  it('verifies signed iyzico v3 webhooks using secretKey, ignores unsigned amounts, and requires iyziEventTime', () => {
    let now = 1_750_000_000_000;
    const provider = new IyzicoPaymentProvider({
      apiKey: API_KEY,
      secretKey: SECRET_KEY,
      baseUrl: IYZICO_SANDBOX_URL,
      now: () => now,
    });

    // Authentic iyzico Checkout Form v3 webhook does not carry paidPrice/price.
    const payloadObj = {
      iyziEventType: 'CHECKOUT_FORM_AUTH',
      iyziEventTime: now,
      iyziPaymentId: '987654321',
      token: 'iyz_tok_1234567890abcdef',
      paymentConversationId: 'tenant-1:idem-00000001',
      status: 'SUCCESS',
    };
    const sig = signIyzicoWebhookV3(SECRET_KEY, payloadObj);
    const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');

    const event = provider.verifyWebhook(rawBody, { [IYZICO_SIGNATURE_HEADER]: sig });
    expect(event).toEqual({
      eventId: 'iyz_CHECKOUT_FORM_AUTH_987654321_SUCCESS',
      sessionId: 'iyz_tok_1234567890abcdef',
      status: 'succeeded',
      amountKurus: 0,
      providerPaymentId: '987654321',
    });

    // Even if an attacker injects unsigned paidPrice, amountKurus remains 0 (untrusted).
    const injectedPrice = Buffer.from(
      JSON.stringify({ ...payloadObj, paidPrice: '1.00' }),
      'utf8',
    );
    expect(
      provider.verifyWebhook(injectedPrice, { [IYZICO_SIGNATURE_HEADER]: sig }).amountKurus,
    ).toBe(0);

    // Missing iyziEventTime -> fail-closed WEBHOOK_INVALID
    const { iyziEventTime: _drop, ...noTime } = payloadObj;
    expect(() =>
      provider.verifyWebhook(Buffer.from(JSON.stringify(noTime), 'utf8'), {
        [IYZICO_SIGNATURE_HEADER]: sig,
      }),
    ).toThrow('WEBHOOK_INVALID');

    // Tampered status -> WEBHOOK_INVALID
    const tampered = Buffer.from(JSON.stringify({ ...payloadObj, status: 'FAILURE' }), 'utf8');
    expect(() =>
      provider.verifyWebhook(tampered, { [IYZICO_SIGNATURE_HEADER]: sig }),
    ).toThrow('WEBHOOK_INVALID');

    // Missing or wrong signature -> WEBHOOK_INVALID
    expect(() => provider.verifyWebhook(rawBody, {})).toThrow('WEBHOOK_INVALID');
    expect(() =>
      provider.verifyWebhook(rawBody, { [IYZICO_SIGNATURE_HEADER]: 'a'.repeat(64) }),
    ).toThrow('WEBHOOK_INVALID');

    // Stale event outside tolerance window -> WEBHOOK_INVALID
    now += IYZICO_WEBHOOK_TOLERANCE_MS + 1;
    expect(() =>
      provider.verifyWebhook(rawBody, { [IYZICO_SIGNATURE_HEADER]: sig }),
    ).toThrow('WEBHOOK_INVALID');
  });

  it('validates iyzico payments config fail-closed outside dev/test', () => {
    const devCfg = loadPaymentsConfig({
      NODE_ENV: 'development',
      PAYMENT_PROVIDER: 'iyzico',
      IYZICO_API_KEY: API_KEY,
      IYZICO_SECRET_KEY: SECRET_KEY,
    });
    expect(devCfg).toEqual({
      provider: 'iyzico',
      apiKey: API_KEY,
      secretKey: SECRET_KEY,
      webhookSecret: SECRET_KEY,
      baseUrl: IYZICO_SANDBOX_URL,
    });

    // Fail closed for unset, production, prod, and staging when sandbox or omitted baseUrl
    for (const NODE_ENV of [undefined, 'production', 'prod', 'staging']) {
      expect(() =>
        loadPaymentsConfig({
          NODE_ENV,
          PAYMENT_PROVIDER: 'iyzico',
          IYZICO_API_KEY: API_KEY,
          IYZICO_SECRET_KEY: SECRET_KEY,
          IYZICO_BASE_URL: IYZICO_SANDBOX_URL,
        }),
      ).toThrow('sandbox');

      expect(() =>
        loadPaymentsConfig({
          NODE_ENV,
          PAYMENT_PROVIDER: 'iyzico',
          IYZICO_API_KEY: API_KEY,
          IYZICO_SECRET_KEY: SECRET_KEY,
        }),
      ).toThrow('geçersiz');
    }

    // SSRF / foreign baseUrl must fail closed
    expect(() =>
      loadPaymentsConfig({
        NODE_ENV: 'development',
        PAYMENT_PROVIDER: 'iyzico',
        IYZICO_API_KEY: API_KEY,
        IYZICO_SECRET_KEY: SECRET_KEY,
        IYZICO_BASE_URL: 'https://evil.example.com',
      }),
    ).toThrow('geçersiz');

    // Production with explicit official prod URL succeeds
    const prodCfg = loadPaymentsConfig({
      NODE_ENV: 'production',
      PAYMENT_PROVIDER: 'iyzico',
      IYZICO_API_KEY: API_KEY,
      IYZICO_SECRET_KEY: SECRET_KEY,
      IYZICO_BASE_URL: IYZICO_PROD_URL,
    });
    expect(prodCfg.provider).toBe('iyzico');
  });
});
