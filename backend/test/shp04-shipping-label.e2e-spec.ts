import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
const KEK = randomBytes(32).toString('base64');
const NAME = 'Gizli Müşteri';
const PHONE = '05551234567';
const ADDRESS = 'Gizli Mah. 7. Sok. No:3';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('SHP-04 shipping label (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugA = `shp4a-${run}`;
  const slugB = `shp4b-${run}`;
  const saved: Record<string, string | undefined> = {};
  let tokenA: string;
  let tokenB: string;
  let tokenViewer: string;
  let company: string;
  let orderId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const post = (path: string, body: object, t = tokenA) =>
    http().post(`/api/v1/${path}`).set(bearer(t)).send(body);
  const label = (t = tokenA, id = orderId) =>
    http().get(`/api/v1/orders/${id}/shipping-label`).set(bearer(t));
  const register = async (slug: string) =>
    (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE'])
      saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `e2es:${KEK}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2es';
    app = await createTestApp();
    tokenA = await register(slugA);
    tokenB = await register(slugB);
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
    const variant = (
      await post('products', {
        companyId: company,
        name: `Ürün ${run}`,
        variants: [{ sku: `T-${run}` }],
      }).expect(201)
    ).body.data.variants[0].id as string;
    orderId = (
      await post('orders', {
        companyId: company,
        currency: 'TRY',
        items: [{ variantId: variant, quantity: 3, unitPrice: '10.00' }],
        customer: {
          firstName: 'Gizli',
          lastName: 'Müşteri',
          phone: PHONE,
          address: ADDRESS,
          district: 'Melikgazi',
          city: 'Kayseri',
        },
      }).expect(201)
    ).body.data.id as string;

    const tenantId = (
      await http().get('/api/v1/auth/me').set(bearer(tokenA)).expect(200)
    ).body.data.tenantId as string;
    const email = `viewer-${run}@test.local`;
    const userId = await seedMember({
      email,
      name: 'Görüntüleyici',
      passwordHash: await hash(PASSWORD),
      memberships: [{ tenantId }],
      lastTenantId: tenantId,
    });
    const pool = ownerPool();
    await pool.query(
      `INSERT INTO user_company_roles (tenant_id, user_id, company_id, role_id)
       SELECT $1, $2, $3, id FROM roles WHERE tenant_id = $1 AND key = 'viewer'`,
      [tenantId, userId, company],
    );
    await pool.end();
    tokenViewer = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await purgeTenants([slugA, slugB]);
  });

  it('refuses while the marketplace has assigned no tracking number', async () => {
    const res = await label().expect(422);
    expect(res.body.error.code).toBe('CARGO_TRACKING_MISSING');
  });

  it('returns the label data with no-store, and audits field names only', async () => {
    const pool = ownerPool();
    await pool.query(
      `UPDATE orders SET tracking_no = $2, cargo_provider = $3, external_order_no = $4 WHERE id = $1`,
      [orderId, 'PZ00822009437', 'DHL eCommerce', '330831071'],
    );
    const res = await label().expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.data).toMatchObject({
      channel: 'manual',
      cargoProvider: 'DHL eCommerce',
      trackingNo: 'PZ00822009437',
      externalOrderNo: '330831071',
      companyName: `Firma ${run}`,
      customer: { name: 'Gizli Müşteri', phone: PHONE },
      address: { text: ADDRESS, district: 'Melikgazi', city: 'Kayseri' },
      items: [{ quantity: 3 }],
    });
    const audit = await pool.query(
      `SELECT action, after::text AS after FROM audit_logs
        WHERE tenant_id = (SELECT id FROM tenants WHERE slug = $1) AND action = 'PII_READ'`,
      [slugA],
    );
    await pool.end();
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);
    const text = JSON.stringify(audit.rows);
    expect(text).toContain('shipping_label');
    expect(text).not.toMatch(/Gizli|Melikgazi|Kayseri|5551234567/);
  });

  it('needs customers:pii: a viewer gets 403 and no audit entry', async () => {
    const pool = ownerPool();
    const count = () =>
      pool
        .query(
          `SELECT count(*)::int AS n FROM audit_logs
            WHERE tenant_id = (SELECT id FROM tenants WHERE slug = $1) AND action = 'PII_READ'`,
          [slugA],
        )
        .then((r) => r.rows[0].n as number);
    const before = await count();
    await label(tokenViewer).expect(403);
    expect(await count()).toBe(before);
    await pool.end();
  });

  it("another tenant gets 404 for this tenant's order; a bad id is 404 too", async () => {
    await label(tokenB).expect(404);
    await label(tokenA, 'not-a-uuid').expect(404);
    await label(tokenA, randomUUID()).expect(404);
  });

  it('needs authentication', async () => {
    await http()
      .get(`/api/v1/orders/${orderId}/shipping-label`)
      .expect(401);
  });
});
