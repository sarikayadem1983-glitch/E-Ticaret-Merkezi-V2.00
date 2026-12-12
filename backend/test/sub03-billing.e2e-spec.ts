import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { MockPaymentProvider } from '../src/payments/mock-payment.provider.js';
import { PAYMENT_PROVIDER } from '../src/payments/payment-provider.js';
import { createTestApp, ownerPool, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
const WEBHOOK_SECRET = 'sub03-e2e-webhook-secret-32-chars!!';

describe('SUB-03 subscription billing cycle & webhooks (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`sub3-a-${run}`, `sub3-b-${run}`];
  const mockProvider = new MockPaymentProvider(WEBHOOK_SECRET);
  let tokenA: string;
  let tokenB: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    app = await createTestApp(
      {},
      { providers: [{ provide: PAYMENT_PROVIDER, useValue: mockProvider }] },
    );

    const regA = await registerOwner(app, {
      tenantName: `SUB3 A ${run}`,
      tenantSlug: slugs[0],
      name: 'Sahip A',
      email: `${slugs[0]}@test.local`,
      password: PASSWORD,
    });
    tokenA = regA.body.data.accessToken as string;

    const regB = await registerOwner(app, {
      tenantName: `SUB3 B ${run}`,
      tenantSlug: slugs[1],
      name: 'Sahip B',
      email: `${slugs[1]}@test.local`,
      password: PASSWORD,
    });
    tokenB = regB.body.data.accessToken as string;
  });

  afterAll(async () => {
    if (app) await app.close();
    // Clean up payment_webhook_events for test tenants before purging tenants
    const pool = ownerPool();
    try {
      await pool.query(
        `DELETE FROM payment_webhook_events WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
        [slugs],
      );
      await pool.query(
        `DELETE FROM payment_checkout_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
        [slugs],
      );
      await pool.query(
        `DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
        [slugs],
      );
    } finally {
      await pool.end();
    }
    await purgeTenants(slugs);
  });

  it('runs idempotent checkout, signed webhook activation + deduplication, plan upgrade, and cancel-at-period-end', async () => {
    const idemKey = `sub3-ok-${run}`;

    // 1. Create checkout session
    const c1 = await http()
      .post('/api/v1/billing/checkout')
      .set(bearer(tokenA))
      .send({
        planCode: 'pro',
        idempotencyKey: idemKey,
        returnUrl: 'https://panel.pazarvision.com.tr/plan',
      })
      .expect(201);
    expect(c1.body.data.amountKurus).toBe(99_900);
    expect(c1.body.data.status).toBe('pending');
    const sessionId = c1.body.data.sessionId as string;

    // 2. Repeating the exact same checkout key returns the same session (no double charge)
    const c2 = await http()
      .post('/api/v1/billing/checkout')
      .set(bearer(tokenA))
      .send({
        planCode: 'pro',
        idempotencyKey: idemKey,
        returnUrl: 'https://panel.pazarvision.com.tr/plan',
      })
      .expect(201);
    expect(c2.body.data.sessionId).toBe(sessionId);

    // 3. Reusing the same idempotencyKey with a different plan -> 409 IDEMPOTENCY_CONFLICT
    await http()
      .post('/api/v1/billing/checkout')
      .set(bearer(tokenA))
      .send({
        planCode: 'business',
        idempotencyKey: idemKey,
        returnUrl: 'https://panel.pazarvision.com.tr/plan',
      })
      .expect(409);

    // 4. Tampered webhook is rejected with 400 WEBHOOK_INVALID
    const signed = mockProvider.complete(sessionId, 'succeeded');
    await http()
      .post('/api/v1/billing/webhooks/mock')
      .set('Content-Type', 'application/json')
      .set(signed.headers)
      .send(signed.body.toString('utf8').replace('99900', '1'))
      .expect(400);

    // 5. Valid signed webhook activates subscription and upgrades tenant plan to 'pro'
    const wh1 = await http()
      .post('/api/v1/billing/webhooks/mock')
      .set('Content-Type', 'application/json')
      .set(signed.headers)
      .send(signed.body.toString('utf8'))
      .expect(200);
    expect(wh1.body.data).toEqual({ processed: true, deduplicated: false, status: 'succeeded' });

    // 6. Replaying the exact same webhook is durably deduplicated
    const wh2 = await http()
      .post('/api/v1/billing/webhooks/mock')
      .set('Content-Type', 'application/json')
      .set(signed.headers)
      .send(signed.body.toString('utf8'))
      .expect(200);
    expect(wh2.body.data).toEqual({ processed: false, deduplicated: true, status: 'succeeded' });

    // Verify subscription state & upgraded plan
    const sub = await http()
      .get('/api/v1/billing/subscription')
      .set(bearer(tokenA))
      .expect(200);
    expect(sub.body.data.subscription.planCode).toBe('pro');
    expect(sub.body.data.subscription.status).toBe('active');
    expect(sub.body.data.subscription.cancelAtPeriodEnd).toBe(false);

    const plan = await http().get('/api/v1/plan').set(bearer(tokenA)).expect(200);
    expect(plan.body.data.plan).toBe('pro');

    // 7. Cancel at period end
    const cancel = await http()
      .post('/api/v1/billing/subscription/cancel')
      .set(bearer(tokenA))
      .expect(200);
    expect(cancel.body.data.cancelAtPeriodEnd).toBe(true);
  });

  it('tracks failed payments into dunning (past_due + nextRetryAt) on tenant B', async () => {
    const c = await http()
      .post('/api/v1/billing/checkout')
      .set(bearer(tokenB))
      .send({
        planCode: 'starter',
        idempotencyKey: `sub3-fail-${run}`,
        returnUrl: 'https://panel.pazarvision.com.tr/plan',
      })
      .expect(201);

    const signedFail = mockProvider.complete(c.body.data.sessionId as string, 'failed');
    const wh = await http()
      .post('/api/v1/billing/webhooks/mock')
      .set('Content-Type', 'application/json')
      .set(signedFail.headers)
      .send(signedFail.body.toString('utf8'))
      .expect(200);
    expect(wh.body.data).toEqual({ processed: true, deduplicated: false, status: 'failed' });

    const sub = await http()
      .get('/api/v1/billing/subscription')
      .set(bearer(tokenB))
      .expect(200);
    expect(sub.body.data.subscription.status).toBe('past_due');
    expect(sub.body.data.subscription.failedPaymentCount).toBe(1);
    expect(sub.body.data.subscription.nextRetryAt).toBeTruthy();

    // Failures 2, 3 -> still past_due; Failure 4 -> cancelled & downgraded to free
    for (let i = 2; i <= 4; i++) {
      const ci = await http()
        .post('/api/v1/billing/checkout')
        .set(bearer(tokenB))
        .send({
          planCode: 'starter',
          idempotencyKey: `sub3-fail-${i}-${run}`,
          returnUrl: 'https://panel.pazarvision.com.tr/plan',
        })
        .expect(201);
      const sf = mockProvider.complete(ci.body.data.sessionId as string, 'failed');
      await http()
        .post('/api/v1/billing/webhooks/mock')
        .set('Content-Type', 'application/json')
        .set(sf.headers)
        .send(sf.body.toString('utf8'))
        .expect(200);
    }

    const finalSub = await http()
      .get('/api/v1/billing/subscription')
      .set(bearer(tokenB))
      .expect(200);
    expect(finalSub.body.data.subscription.status).toBe('cancelled');
    expect(finalSub.body.data.subscription.planCode).toBe('free');
    expect(finalSub.body.data.subscription.failedPaymentCount).toBe(4);
    expect(finalSub.body.data.subscription.nextRetryAt).toBeNull();

    // Cancelling an already-cancelled subscription returns 409
    await http()
      .post('/api/v1/billing/subscription/cancel')
      .set(bearer(tokenB))
      .expect(409);
  });

  it('prevents duplicate provider sessions under concurrent double-click and deduplicates concurrent webhook replays', async () => {
    const spy = vi.spyOn(mockProvider, 'createCheckout');
    const idemKey = `sub3-race-${run}`;

    try {
      // Simulate 3 concurrent clicks / network retries with the same idempotencyKey
      const results = await Promise.all([
        http()
          .post('/api/v1/billing/checkout')
          .set(bearer(tokenA))
          .send({
            planCode: 'business',
            idempotencyKey: idemKey,
            returnUrl: 'https://panel.pazarvision.com.tr/plan',
          }),
        http()
          .post('/api/v1/billing/checkout')
          .set(bearer(tokenA))
          .send({
            planCode: 'business',
            idempotencyKey: idemKey,
            returnUrl: 'https://panel.pazarvision.com.tr/plan',
          }),
        http()
          .post('/api/v1/billing/checkout')
          .set(bearer(tokenA))
          .send({
            planCode: 'business',
            idempotencyKey: idemKey,
            returnUrl: 'https://panel.pazarvision.com.tr/plan',
          }),
      ]);

      for (const r of results) {
        expect(r.status).toBe(201);
      }
      const uniqueSessionIds = new Set(
        results.map((r) => r.body.data.sessionId as string),
      );
      expect(uniqueSessionIds.size).toBe(1);
      // Provider must be invoked exactly ONCE across all concurrent retries
      expect(spy).toHaveBeenCalledTimes(1);

      const sessionId = results[0].body.data.sessionId as string;
      const signed = mockProvider.complete(sessionId, 'succeeded');

      // Concurrent duplicate webhook deliveries must process exactly once
      const [w1, w2] = await Promise.all([
        http()
          .post('/api/v1/billing/webhooks/mock')
          .set('Content-Type', 'application/json')
          .set(signed.headers)
          .send(signed.body.toString('utf8')),
        http()
          .post('/api/v1/billing/webhooks/mock')
          .set('Content-Type', 'application/json')
          .set(signed.headers)
          .send(signed.body.toString('utf8')),
      ]);

      expect(w1.status).toBe(200);
      expect(w2.status).toBe(200);
      const processedCount = [w1.body.data.processed, w2.body.data.processed].filter(
        Boolean,
      ).length;
      const dedupCount = [w1.body.data.deduplicated, w2.body.data.deduplicated].filter(
        Boolean,
      ).length;
      expect(processedCount).toBe(1);
      expect(dedupCount).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
