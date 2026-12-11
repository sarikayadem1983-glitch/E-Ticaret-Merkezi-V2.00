import { describe, expect, it } from 'vitest';
import {
  MockPaymentProvider,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  WEBHOOK_TOLERANCE_MS,
} from './mock-payment.provider.js';
import type { CheckoutInput } from './payment-provider.js';
import { loadPaymentsConfig } from './payments.config.js';

const SECRET = 's'.repeat(32);
const input = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  tenantId: 't1',
  planCode: 'pro',
  amountKurus: 99_900,
  currency: 'TRY',
  customer: { email: 'a@b.test', name: 'Ayşe' },
  idempotencyKey: 'key-00000001',
  returnUrl: 'https://panel.example.com/plan',
  ...over,
});

describe('MockPaymentProvider (SUB-02)', () => {
  it('is idempotent per tenant + key and refuses changed terms', async () => {
    const p = new MockPaymentProvider(SECRET);
    const a = await p.createCheckout(input());
    expect(await p.createCheckout(input())).toEqual(a);
    expect(
      (await p.createCheckout(input({ tenantId: 't2' }))).sessionId,
    ).not.toBe(a.sessionId);
    await expect(p.createCheckout(input({ amountKurus: 1 }))).rejects.toThrow(
      'INVALID_INPUT',
    );
    expect(a.redirectUrl.startsWith('https://')).toBe(true);
    expect(a.status).toBe('pending');
  });

  it.each([
    { amountKurus: 0 },
    { amountKurus: 10.5 },
    { currency: 'USD' as never },
    { idempotencyKey: 'short' },
    { returnUrl: 'http://panel.example.com' },
    { customer: { email: 'x', name: 'A' } },
    { tenantId: '' },
    { planCode: 5 as never },
    { customer: undefined as never },
  ])('refuses bad input %#', async (over) => {
    await expect(
      new MockPaymentProvider(SECRET).createCheckout(input(over)),
    ).rejects.toThrow('INVALID_INPUT');
  });

  it('completes a payment once; the webhook verifies and later outcomes do not change it', async () => {
    const p = new MockPaymentProvider(SECRET);
    const { sessionId } = await p.createCheckout(input());
    const hook = p.complete(sessionId, 'succeeded');
    const event = p.verifyWebhook(hook.body, hook.headers);
    expect(event).toMatchObject({
      sessionId,
      status: 'succeeded',
      amountKurus: 99_900,
    });
    expect(event.providerPaymentId).toMatch(/^pay_/);
    p.complete(sessionId, 'failed');
    expect((await p.getPayment('t1', sessionId)).status).toBe('succeeded');
    await expect(p.getPayment('t2', sessionId)).rejects.toThrow('NOT_FOUND');
    await expect(p.getPayment('t1', 'mock_nope')).rejects.toThrow('NOT_FOUND');
  });

  it('refuses tampered, foreign-secret, stale or malformed webhooks', async () => {
    let now = 1_000_000_000_000;
    const p = new MockPaymentProvider(SECRET, () => now);
    const { sessionId } = await p.createCheckout(input());
    const hook = p.complete(sessionId, 'succeeded');

    const tampered = Buffer.from(hook.body.toString().replace('99900', '1'));
    expect(() => p.verifyWebhook(tampered, hook.headers)).toThrow(
      'WEBHOOK_INVALID',
    );

    const other = new MockPaymentProvider('x'.repeat(32), () => now).sign(
      hook.body,
    );
    expect(() => p.verifyWebhook(other.body, other.headers)).toThrow(
      'WEBHOOK_INVALID',
    );

    expect(() => p.verifyWebhook(hook.body, {})).toThrow('WEBHOOK_INVALID');
    expect(() =>
      p.verifyWebhook(hook.body, { ...hook.headers, [SIGNATURE_HEADER]: 'zz' }),
    ).toThrow('WEBHOOK_INVALID');

    const notJson = p.sign(Buffer.from('nope'));
    expect(() => p.verifyWebhook(notJson.body, notJson.headers)).toThrow(
      'WEBHOOK_INVALID',
    );
    const zero = p.sign(
      Buffer.from(
        JSON.stringify({
          eventId: 'e',
          sessionId,
          status: 'succeeded',
          amountKurus: 0,
          providerPaymentId: null,
        }),
      ),
    );
    expect(() => p.verifyWebhook(zero.body, zero.headers)).toThrow(
      'WEBHOOK_INVALID',
    );
    const badShape = p.sign(Buffer.from('{"eventId":1}'));
    expect(() => p.verifyWebhook(badShape.body, badShape.headers)).toThrow(
      'WEBHOOK_INVALID',
    );

    now += WEBHOOK_TOLERANCE_MS + 1;
    expect(() => p.verifyWebhook(hook.body, hook.headers)).toThrow(
      'WEBHOOK_INVALID',
    );
    expect(hook.headers[TIMESTAMP_HEADER]).toMatch(/^\d+$/);
  });

  it('needs a long webhook secret', () => {
    expect(() => new MockPaymentProvider('short')).toThrow();
  });
});

describe('payments config (SUB-02)', () => {
  it('defaults to none, accepts mock outside production only', () => {
    expect(loadPaymentsConfig({}).provider).toBe('none');
    expect(
      loadPaymentsConfig({
        PAYMENT_PROVIDER: 'mock',
        PAYMENT_WEBHOOK_SECRET: SECRET,
        NODE_ENV: 'test',
      }).provider,
    ).toBe('mock');
    for (const NODE_ENV of [undefined, 'Production', 'prod', 'staging']) {
      expect(() =>
        loadPaymentsConfig({
          PAYMENT_PROVIDER: 'mock',
          PAYMENT_WEBHOOK_SECRET: SECRET,
          NODE_ENV,
        }),
      ).toThrow('üretimde');
    }
    expect(() =>
      loadPaymentsConfig({
        PAYMENT_PROVIDER: 'mock',
        PAYMENT_WEBHOOK_SECRET: SECRET,
        NODE_ENV: 'production',
      }),
    ).toThrow('üretimde');
    expect(() =>
      loadPaymentsConfig({ PAYMENT_PROVIDER: 'mock', NODE_ENV: 'test' }),
    ).toThrow('32');
    expect(() => loadPaymentsConfig({ PAYMENT_PROVIDER: 'unknown-gw' })).toThrow(
      'desteklenmiyor',
    );
  });
});
