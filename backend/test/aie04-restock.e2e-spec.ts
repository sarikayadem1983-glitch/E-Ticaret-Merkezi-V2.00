import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('AIE-04 restock advice (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`aie4-a-${run}`, `aie4-b-${run}`];
  const tokens: string[] = [];
  let variantId: string;

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http()
      .post(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${tokens[0]}` })
      .send(body);
  const restock = (token = tokens[0], query = '') =>
    http()
      .get(`/api/v1/reports/restock${query}`)
      .set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createTestApp();
    for (const slug of slugs) {
      const res = await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      });
      tokens.push(res.body.data.accessToken as string);
    }
    const taxNumber = '0123456789'
      .split('')
      .map((d) => `234567891${d}`)
      .find(isValidVkn)!;
    const companyId = (
      await post('companies', {
        legalName: 'Yenileme Ltd',
        taxNumber,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id as string;
    variantId = (
      await post('products', {
        companyId,
        name: 'Çay',
        variants: [{ sku: 'CAY-1' }],
      }).expect(201)
    ).body.data.variants[0].id as string;
    const warehouseId = (
      await post('warehouses', { companyId, name: 'Ana' }).expect(201)
    ).body.data.id as string;
    await post('stock-movements', {
      warehouseId,
      variantId,
      quantity: 150,
      reason: 'opening',
    }).expect(201);
    // Two units sold on each of the last 56 days: 38 left on the shelf.
    const pool = ownerPool();
    try {
      await pool.query(
        `INSERT INTO stock_movements (id, tenant_id, company_id, warehouse_id, variant_id, quantity, reason, created_at)
         SELECT gen_random_uuid(), tenant_id, company_id, id, $2, -2, 'order', now() - (d - 0.5) * interval '1 day'
         FROM warehouses, generate_series(1, 56) d WHERE id = $1`,
        [warehouseId, variantId],
      );
    } finally {
      await pool.end();
    }
    const supplierId = (
      await post('purchasing/suppliers', {
        companyId,
        name: 'Toptancı',
      }).expect(201)
    ).body.data.id as string;
    await post('purchasing/orders', {
      supplierId,
      warehouseId,
      lines: [{ variantId, quantity: 10 }],
    }).expect(201);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('advises what to reorder, counting stock already on order', async () => {
    const res = await restock().expect(200);
    // 2/day × (7 + 30) = 74, minus 38 available and 10 on order.
    expect(res.body.data).toEqual([
      expect.objectContaining({
        variantId,
        dailyRate: '2.00',
        available: 38,
        incoming: 10,
        suggestedQty: 26,
      }),
    ]);
    expect(res.body.meta).toMatchObject({
      leadDays: 7,
      coverDays: 30,
      backtest: { wape: '0.00' },
    });
  });

  it('follows the lead and cover days and shows nothing to another store', async () => {
    const res = await restock(tokens[0], '?lead_days=14&cover_days=46').expect(
      200,
    );
    expect(res.body.data[0].suggestedQty).toBe(72);
    expect((await restock(tokens[1]).expect(200)).body.data).toEqual([]);
    await restock(tokens[0], '?lead_days=0').expect(422);
  });
});
