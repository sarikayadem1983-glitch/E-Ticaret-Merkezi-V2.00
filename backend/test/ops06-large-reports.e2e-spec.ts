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

/** Past ~16k orders the relation load used to exceed PostgreSQL's parameter limit. */
const ORDERS = 17_000;

describe('OPS-06 reports over many orders (e2e)', () => {
  let app: INestApplication<App>;
  const slug = `ops06-${randomUUID().slice(0, 8)}`;
  let token: string;

  const http = () => request(app.getHttpServer());
  const get = (path: string) =>
    http()
      .get(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createTestApp();
    const reg = await registerOwner(app, {
      tenantName: slug,
      tenantSlug: slug,
      name: 'Sahip',
      email: `${slug}@test.local`,
      password: 'Correct-Horse-9',
    });
    token = reg.body.data.accessToken as string;
    const tax = '0123456789'
      .split('')
      .map((d) => `123456789${d}`)
      .find(isValidVkn)!;
    const company = await http()
      .post('/api/v1/companies')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        legalName: 'Ops Ltd',
        taxNumber: tax,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      })
      .expect(201);

    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{ id: string }>(
        'SELECT id FROM tenants WHERE slug = $1',
        [slug],
      );
      const ids = [rows[0].id, company.body.data.id as string];
      await pool.query(
        `INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, updated_at)
         SELECT gen_random_uuid(), $1, $2, 'manual', 'delivered', 'TRY', 100, 100,
                timestamptz '2026-03-10 09:00+03' + i * interval '1 second', now()
         FROM generate_series(1, ${ORDERS}) i`,
        ids,
      );
      await pool.query('ANALYZE orders');
      await pool.query(
        `INSERT INTO order_items (id, tenant_id, company_id, order_id, sku, name, quantity, unit_price, line_total, updated_at)
         SELECT gen_random_uuid(), tenant_id, company_id, id, 'S-1', 'Ürün', 1, 100, 100, now()
         FROM orders WHERE tenant_id = $1 AND company_id = $2`,
        ids,
      );
      await pool.query('ANALYZE order_items');
    } finally {
      await pool.end();
    }
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants([slug]);
  }, 120_000);

  const range = 'from=2026-03-01&to=2026-03-31';

  it('builds the profit report', async () => {
    const res = await get(`profit/report?${range}&group_by=day`).expect(200);
    expect(res.body.data[0].orders).toBe(ORDERS);
  }, 120_000);

  it('builds the sales report', async () => {
    const res = await get(`reports/sales?${range}&group_by=day`).expect(200);
    expect(res.body.meta.totals[0]).toMatchObject({
      orders: ORDERS,
      revenue: '1700000.00',
    });
  }, 120_000);
});
