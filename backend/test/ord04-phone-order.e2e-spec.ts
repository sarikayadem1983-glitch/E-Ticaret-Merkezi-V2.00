import { randomBytes, randomUUID } from 'node:crypto';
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

const PASSWORD = 'Correct-Horse-9';
const KEK = randomBytes(32).toString('base64');

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('ORD-04 phone order entry (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `ord4-${run}`;
  const saved: Record<string, string | undefined> = {};
  let token: string;
  let company: string;
  let variant: string;
  let warehouse: string;

  const http = () => request(app.getHttpServer());
  const bearer = () => ({ Authorization: `Bearer ${token}` });
  const post = (path: string, body: object) =>
    http().post(`/api/v1/${path}`).set(bearer()).send(body);
  const order = (extra: object, quantity = 2) =>
    post('orders', {
      companyId: company,
      currency: 'TRY',
      items: [{ variantId: variant, quantity, unitPrice: '10.00' }],
      ...extra,
    });
  const level = async () =>
    (
      await http()
        .get('/api/v1/stock-levels')
        .query({ warehouse_id: warehouse, variant_id: variant })
        .set(bearer())
        .expect(200)
    ).body.data[0] as { onHand: number; reserved: number };
  const orderCount = async () =>
    (await http().get('/api/v1/orders').set(bearer()).expect(200)).body.meta
      .total as number;

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE'])
      saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `e2eo:${KEK}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2eo';
    app = await createTestApp();
    token = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;
    company = (
      await post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: uniqueVkn(),
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id as string;
    variant = (
      await post('products', {
        companyId: company,
        name: `Ürün ${run}`,
        variants: [{ sku: `T-${run}` }],
      }).expect(201)
    ).body.data.variants[0].id as string;
    warehouse = (
      await post('warehouses', {
        companyId: company,
        name: 'Ana',
        isDefault: true,
      }).expect(201)
    ).body.data.id as string;
    await post('stock-movements', {
      warehouseId: warehouse,
      variantId: variant,
      quantity: 5,
      reason: 'opening',
    }).expect(201);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await purgeTenants([slug]);
  });

  it('stores the caller as an encrypted customer and reserves stock', async () => {
    const res = await order({
      reserveStock: true,
      customer: {
        firstName: 'Ayşe',
        lastName: 'Yılmaz',
        phone: '05550000000',
        city: 'İzmir',
      },
    }).expect(201);
    expect(await level()).toMatchObject({ onHand: 5, reserved: 2 });
    const customerId = res.body.data.customerId as string;
    expect(customerId).toBeTruthy();

    const shown = await http()
      .get(`/api/v1/customers/${customerId}`)
      .query({ reveal: 'true' })
      .set(bearer())
      .expect(200);
    expect(JSON.stringify(shown.body)).toContain('05550000000');

    // Nothing readable at rest or in the audit trail.
    const pool = ownerPool();
    const stored = await pool.query(
      'SELECT encode(pii_ciphertext, $2) AS raw FROM customers WHERE id = $1',
      [customerId, 'escape'],
    );
    const audit = await pool.query(
      'SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = (SELECT id FROM tenants WHERE slug = $1) AND (after::text LIKE $2 OR before::text LIKE $2)',
      [slug, '%05550000000%'],
    );
    await pool.end();
    expect(stored.rows[0].raw).not.toContain('05550000000');
    expect(audit.rows[0].n).toBe(0);
  });

  it('creates nothing when the stock does not cover the order', async () => {
    const before = await orderCount();
    await order(
      {
        reserveStock: true,
        customer: { firstName: 'Ali', phone: '05551111111' },
      },
      4,
    ).expect(409);
    expect(await orderCount()).toBe(before);
    expect(await level()).toMatchObject({ reserved: 2 });
  });

  it('keeps the old behaviour without the new fields', async () => {
    const res = await order({}).expect(201);
    expect(res.body.data.customerId ?? null).toBeNull();
    expect(await level()).toMatchObject({ reserved: 2 });
  });

  it('validates the customer', async () => {
    await order({ customer: { firstName: '', phone: '05550000000' } }).expect(
      422,
    );
    await order({ customer: { firstName: 'Ali' } }).expect(422);
  });
});
