import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  createTestApp,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('CMP-01 Channel campaigns & automatic price revert (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`cmp-a-${run}`, `cmp-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let companyId: string;
  let productId: string;
  let variantId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  const readTrendyolPrice = async (): Promise<string> => {
    const res = await http()
      .get(`/api/v1/products/${productId}`)
      .set(auth())
      .expect(200);
    const variant = res.body.data.variants.find(
      (v: { id: string }) => v.id === variantId,
    );
    const price = variant.prices.find(
      (p: { channel: string }) => p.channel === 'trendyol',
    );
    return price.amount as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
    const regA = await registerOwner(app, {
      tenantName: slugs[0],
      tenantSlug: slugs[0],
      name: 'Owner A',
      email: `${slugs[0]}@test.local`,
      password,
    });
    tokenA = regA.body.data.accessToken as string;

    const regB = await registerOwner(app, {
      tenantName: slugs[1],
      tenantSlug: slugs[1],
      name: 'Owner B',
      email: `${slugs[1]}@test.local`,
      password,
    });
    tokenB = regB.body.data.accessToken as string;

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}1`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Kampanya Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const prod = (
      await http()
        .post('/api/v1/products')
        .set(auth())
        .send({
          companyId,
          name: 'Kampanya Test Ürünü',
          variants: [
            {
              sku: `CMP-${run}`,
              prices: [
                { channel: 'list', amount: '200.00', currency: 'TRY' },
                { channel: 'trendyol', amount: '200.00', currency: 'TRY' },
              ],
            },
          ],
        })
        .expect(201)
    ).body.data;
    productId = prod.id as string;
    variantId = prod.variants[0].id as string;
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('rejects unauthenticated requests', async () => {
    await http().get(`/api/v1/companies/${companyId}/campaigns`).expect(401);
  });

  it('creates campaign, blocks overlapping schedule, activates price, and auto-reverts on end via reconcile', async () => {
    const startsAt = '2026-12-20T09:00:00.000Z';
    const endsAt = '2026-12-20T18:00:00.000Z';

    const created = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns`)
        .set(auth())
        .send({
          name: 'Yılbaşı Flaş %20',
          channel: 'trendyol',
          discountType: 'percentage',
          discountValue: '20',
          startsAt,
          endsAt,
          variantIds: [variantId],
        })
        .expect(201)
    ).body.data;

    expect(created.status).toBe('scheduled');
    expect(created.items).toHaveLength(1);
    expect(created.items[0].originalAmount).toBe('200.00');
    expect(created.items[0].campaignAmount).toBe('160.00');

    // Overlapping campaign on same variant + channel must fail with 409
    await http()
      .post(`/api/v1/companies/${companyId}/campaigns`)
      .set(auth())
      .send({
        name: 'Çakışan Kampanya',
        channel: 'trendyol',
        discountType: 'fixed_amount',
        discountValue: '10',
        startsAt: '2026-12-20T12:00:00.000Z',
        endsAt: '2026-12-20T20:00:00.000Z',
        variantIds: [variantId],
      })
      .expect(409);

    // Price is still 200.00 before activation
    expect(await readTrendyolPrice()).toBe('200.00');

    // Activate campaign -> price drops to 160.00
    const activated = (
      await http()
        .post(`/api/v1/campaigns/${created.id}/activate`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(activated.status).toBe('active');
    expect(activated.items[0].applied).toBe(true);
    expect(await readTrendyolPrice()).toBe('160.00');

    // Double activate -> 409
    await http()
      .post(`/api/v1/campaigns/${created.id}/activate`)
      .set(auth())
      .expect(409);

    // Tenant B cannot view or revert Tenant A's campaign
    await http()
      .get(`/api/v1/campaigns/${created.id}`)
      .set(auth(tokenB))
      .expect(404);
    await http()
      .post(`/api/v1/campaigns/${created.id}/revert`)
      .set(auth(tokenB))
      .expect(404);

    // Reconcile after endsAt -> campaign ends and price automatically reverts to 200.00
    const rec = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns/reconcile`)
        .set(auth())
        .send({ asOf: '2026-12-20T19:00:00.000Z' })
        .expect(200)
    ).body.data;
    expect(rec.revertedIds).toContain(created.id);
    expect(await readTrendyolPrice()).toBe('200.00');

    const afterEnd = (
      await http()
        .get(`/api/v1/campaigns/${created.id}`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(afterEnd.status).toBe('ended');
    expect(afterEnd.items[0].reverted).toBe(true);
  });

  it('auto-activates due scheduled campaign via reconcile and supports manual revert', async () => {
    const created = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns`)
        .set(auth())
        .send({
          name: 'Sabit Fiyat Kampanyası',
          channel: 'trendyol',
          discountType: 'fixed_price',
          discountValue: '149.90',
          startsAt: '2026-12-25T10:00:00.000Z',
          endsAt: '2026-12-25T22:00:00.000Z',
          variantIds: [variantId],
        })
        .expect(201)
    ).body.data;

    const rec = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns/reconcile`)
        .set(auth())
        .send({ asOf: '2026-12-25T12:00:00.000Z' })
        .expect(200)
    ).body.data;
    expect(rec.activatedIds).toContain(created.id);
    expect(await readTrendyolPrice()).toBe('149.90');

    const reverted = (
      await http()
        .post(`/api/v1/campaigns/${created.id}/revert`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(reverted.status).toBe('ended');
    expect(await readTrendyolPrice()).toBe('200.00');
  });
});
