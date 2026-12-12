import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

describe('AIU-03 Bulk AI enrichment with quota stop & partial result (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`aiu3-a-${run}`, `aiu3-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let companyId: string;
  const productIds: string[] = [];
  const prevLimit = process.env.AI_MONTHLY_REQUEST_LIMIT;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.AI_MONTHLY_REQUEST_LIMIT = '2';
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

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}7`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Toplu AI Test A.Ş.',
          taxNumber,
          taxOffice: 'Şişli',
          addressLine: 'Mecidiyeköy',
          district: 'Şişli',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    for (let i = 1; i <= 3; i++) {
      const p = (
        await http()
          .post('/api/v1/products')
          .set(auth())
          .send({
            companyId,
            name: `Toplu Ürün ${i}`,
            variants: [
              {
                sku: `AIU3-${i}-${run}`,
                prices: [{ channel: 'list', amount: '100.00', currency: 'TRY' }],
              },
            ],
          })
          .expect(201)
      ).body.data;
      productIds.push(p.id as string);
    }
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    if (prevLimit === undefined) delete process.env.AI_MONTHLY_REQUEST_LIMIT;
    else process.env.AI_MONTHLY_REQUEST_LIMIT = prevLimit;
  });

  it('enriches products up to monthly tenant quota, stops cleanly on limit, reports partial result, and isolates tenants', async () => {
    await http()
      .post(`/api/v1/companies/${companyId}/ai-upload/bulk-enrich`)
      .send({ channel: 'trendyol' })
      .expect(401);

    await http()
      .post(`/api/v1/companies/${companyId}/ai-upload/bulk-enrich`)
      .set(auth(tokenB))
      .send({ channel: 'trendyol' })
      .expect(404);

    const res = (
      await http()
        .post(`/api/v1/companies/${companyId}/ai-upload/bulk-enrich`)
        .set(auth())
        .send({ channel: 'trendyol', productIds })
        .expect(200)
    ).body.data;

    expect(res).toMatchObject({
      channel: 'trendyol',
      totalTargeted: 3,
      processedCount: 2,
      skippedQuotaCount: 1,
      stoppedByQuota: true,
      remainingQuota: 0,
    });
    expect(res.suggestions).toHaveLength(2);
    expect(res.suggestions.every((s: { status: string }) => s.status === 'pending')).toBe(
      true,
    );
    expect(res.skippedProductIds).toHaveLength(1);

    // Usage ledger reflects exactly 2 requests (quota respected)
    const usage = (
      await http().get('/api/v1/ai-upload/usage').set(auth()).expect(200)
    ).body.data;
    expect(usage.requestsCount).toBe(2);
    expect(usage.limit).toBe(2);
  });
});
