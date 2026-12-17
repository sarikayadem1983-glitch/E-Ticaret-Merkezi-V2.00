import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('CMP-03 Campaign advice (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`adv-a-${run}`, `adv-b-${run}`];
  const password = 'Correct-Horse-9';
  const sku = `ADV-${run}`;
  let tokenA: string;
  let tokenB: string;
  let companyId: string;
  let campaignId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });
  const url = (query = '', company = companyId) =>
    `/api/v1/companies/${company}/campaign-advice${query}`;

  beforeAll(async () => {
    app = await createTestApp();
    const register = async (slug: string) =>
      (
        await registerOwner(app, {
          tenantName: slug,
          tenantSlug: slug,
          name: 'Owner',
          email: `${slug}@test.local`,
          password,
        })
      ).body.data.accessToken as string;
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}3`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);
    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Öneri Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const variantId = (
      await http()
        .post('/api/v1/products')
        .set(auth())
        .send({
          companyId,
          name: 'Öneri Ürünü',
          variants: [
            {
              sku,
              prices: [{ channel: 'trendyol', amount: '200.00', currency: 'TRY' }],
            },
          ],
        })
        .expect(201)
    ).body.data.variants[0].id as string;

    campaignId = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns`)
        .set(auth())
        .send({
          name: 'Öneri Kampanyası',
          channel: 'trendyol',
          discountType: 'percentage',
          discountValue: '10',
          startsAt: '2026-12-10T00:00:00.000Z',
          endsAt: '2026-12-31T00:00:00.000Z',
          variantIds: [variantId],
        })
        .expect(201)
    ).body.data.id as string;
    await http()
      .post(`/api/v1/campaigns/${campaignId}/activate`)
      .set(auth())
      .expect(200);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('rejects unauthenticated requests', async () => {
    await http().get(url()).expect(401);
  });

  it('returns read-only advice for the started campaign and changes nothing', async () => {
    const before = await ownerPool().query(
      'SELECT count(*)::int AS n FROM campaigns WHERE company_id = $1',
      [companyId],
    );
    const res = await http().get(url()).set(auth()).expect(200);
    expect(res.body.meta.readOnly).toBe(true);
    expect(res.body.meta.provider).toBe('rule');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].campaignId).toBe(campaignId);

    const one = await http()
      .get(url(`?campaign_id=${campaignId}`))
      .set(auth())
      .expect(200);
    expect(one.body.data).toHaveLength(1);

    const after = await ownerPool().query(
      'SELECT count(*)::int AS n FROM campaigns WHERE company_id = $1',
      [companyId],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('has no write endpoint', async () => {
    await http().post(url()).set(auth()).send({}).expect(404);
    await http().patch(url()).set(auth()).send({}).expect(404);
  });

  it('validates the query', async () => {
    await http().get(url('?limit=11')).set(auth()).expect(422);
    await http().get(url('?campaign_id=not-a-uuid')).set(auth()).expect(422);
  });

  it('404 for an unknown campaign', async () => {
    await http()
      .get(url(`?campaign_id=${randomUUID()}`))
      .set(auth())
      .expect(404);
  });

  it('isolates tenants', async () => {
    await http().get(url()).set(auth(tokenB)).expect(404);
    await http()
      .get(url(`?campaign_id=${campaignId}`))
      .set(auth(tokenB))
      .expect((r) => {
        if (![403, 404].includes(r.status)) throw new Error(`status ${r.status}`);
      });
  });
});
