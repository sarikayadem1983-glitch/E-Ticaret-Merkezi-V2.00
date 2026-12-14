import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { MockPaymentProvider } from '../src/payments/mock-payment.provider.js';
import { PAYMENT_PROVIDER } from '../src/payments/payment-provider.js';
import { PlansService } from '../src/plans/plans.service.js';
import { TenantContext } from '../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const DAY = 86_400_000;
const RETURN_URL = 'https://panel.example.com.tr/portals';

describe('OPS-04 portals bought one by one, test payment (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ops04p-a-${run}`, `ops04p-b-${run}`];
  const tokens: string[] = [];
  let tenantId: string;

  const http = () => request(app.getHttpServer());
  const get = (path: string, t = 0) =>
    http()
      .get(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${tokens[t]}` });
  const post = (path: string, body: object, t = 0) =>
    http()
      .post(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${tokens[t]}` })
      .send(body);
  const plans = <T>(fn: (service: PlansService) => Promise<T>) =>
    TenantContext.run(tenantId, () => fn(app.get(PlansService)));
  const checkout = (modules: string[], key: string) =>
    post('billing/portals/checkout', {
      modules,
      idempotencyKey: `${key}-${run}`,
      returnUrl: RETURN_URL,
    });
  const panel = async () => {
    const res = await get('billing/portals').expect(200);
    return (
      res.body.data.portals as {
        module: string;
        open: boolean;
        periodEnd: string | null;
        blocked: string | null;
      }[]
    ).find((p) => p.module === 'panel')!;
  };
  const daysLeft = (iso: string | null) =>
    Math.round((Date.parse(iso!) - Date.now()) / DAY);

  beforeAll(async () => {
    app = await createTestApp(
      {},
      {
        providers: [
          {
            provide: PAYMENT_PROVIDER,
            useValue: new MockPaymentProvider(
              'ops04-purchase-e2e-webhook-secret-32!',
            ),
          },
        ],
      },
    );
    for (const slug of slugs) {
      const reg = await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      });
      tokens.push(reg.body.data.accessToken as string);
    }
    tenantId = claims(tokens[0]).tid;
    // An invoice-only store: the panel is the portal it can still buy.
    await plans((p) => p.changeProduct('faturakes', 'fk-trial', 'e2e'));
    await plans((p) => p.changeProduct('pazarvision', 'off', 'e2e'));
  });

  afterAll(async () => {
    if (app) await app.close();
    const pool = ownerPool();
    try {
      for (const table of [
        'payment_webhook_events',
        'payment_checkout_sessions',
      ]) {
        await pool.query(
          `DELETE FROM ${table} WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ANY($1))`,
          [slugs],
        );
      }
    } finally {
      await pool.end();
    }
    await purgeTenants(slugs);
  });

  it('sells only closed portals at the server price and opens them when paid', async () => {
    await get('products').expect(403);
    expect((await panel()).blocked).toBeNull();
    await checkout(['trendyol'], 'open').expect(409);
    await checkout(['nope'], 'bad').expect(422);

    const first = await checkout(['panel'], 'first').expect(201);
    expect(first.body.data.amountKurus).toBe(49_900);
    expect((await panel()).open).toBe(false);
    const again = await checkout(['panel'], 'first').expect(201);
    expect(again.body.data.sessionId).toBe(first.body.data.sessionId);

    const sessionId = first.body.data.sessionId as string;
    await post('billing/portals/test-payment', { sessionId }, 1).expect(404);
    await post('billing/portals/test-payment', { sessionId }).expect(200);
    await get('products').expect(200);
    expect(daysLeft((await panel()).periodEnd)).toBe(30);

    // Paying the same session again adds nothing.
    await post('billing/portals/test-payment', { sessionId }).expect(200);
    expect(daysLeft((await panel()).periodEnd)).toBe(30);
    // A renewal keeps the time still left.
    const renew = await checkout(['panel'], 'renew').expect(201);
    await post('billing/portals/test-payment', {
      sessionId: renew.body.data.sessionId,
    }).expect(200);
    expect(daysLeft((await panel()).periodEnd)).toBe(60);
    const sub = await get('billing/subscription').expect(200);
    expect(sub.body.data.subscription).toBeNull();
  });

  it('keeps the paid period across an operator switch', async () => {
    const before = (await panel()).periodEnd;
    await plans((p) => p.setModule('panel', 'disabled', 'e2e'));
    await plans((p) => p.setModule('panel', 'active', 'e2e'));
    expect((await panel()).periodEnd).toBe(before);
  });

  it('lets a store with nothing left open buy again', async () => {
    const pool = ownerPool();
    try {
      await pool.query(
        `UPDATE tenant_modules SET period_end = now() - interval '1 day' WHERE tenant_id = $1`,
        [tenantId],
      );
      await pool.query(
        `INSERT INTO tenant_modules (tenant_id, module, status, reason, updated_at)
         VALUES ($1, 'efatura', 'disabled', 'e2e', now())`,
        [tenantId],
      );
      await get('billing/subscription').expect(403);
      await checkout(['panel'], 'locked').expect(201);
      await pool.query(
        `DELETE FROM tenant_modules WHERE tenant_id = $1 AND module = 'efatura'`,
        [tenantId],
      );
    } finally {
      await pool.end();
    }
  });

  it('never reopens a portal the operator closed', async () => {
    const paid = await checkout(['panel'], 'late').expect(201);
    await plans((p) => p.setModule('panel', 'disabled', 'e2e'));
    await post('billing/portals/test-payment', {
      sessionId: paid.body.data.sessionId,
    }).expect(200);
    expect(await panel()).toMatchObject({
      open: false,
      blocked: 'closed_by_admin',
    });
    await get('products').expect(403);
    await checkout(['panel'], 'after').expect(409);
  });
});
