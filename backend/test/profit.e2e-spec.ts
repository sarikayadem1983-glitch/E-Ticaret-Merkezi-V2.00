import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash as hashPassword } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  systemRoleId,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('profit cost profiles, commissions, overrides & variant desi (e2e, PRF-01)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`prf-a-${run}`, `prf-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let companyA: string;
  let categoryA: string;
  let productA: string;
  let variantA: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  const register = async (slug: string) =>
    (
      await registerOwner(app, {
        tenantName: `Mağaza ${slug}`,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);

    companyA = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: 'Kâr Test A.Ş.',
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cd. 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    categoryA = (
      await http()
        .post('/api/v1/categories')
        .set(bearer(tokenA))
        .send({ name: 'Elektronik', slug: `elektronik-${run}` })
        .expect(201)
    ).body.data.id as string;

    const prod = (
      await http()
        .post('/api/v1/products')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          categoryId: categoryA,
          name: 'Desi Test Ürünü',
          variants: [{ sku: `PRF-SKU-${run}`, desi: '2.50' }],
        })
        .expect(201)
    ).body.data as { id: string; variants: { id: string; desi: string | null }[] };

    productA = prod.id;
    variantA = prod.variants[0].id;
    expect(prod.variants[0].desi).toBe('2.50');
  });

  afterAll(async () => {
    await app.close();
    await purgeTenants(slugs);
  });

  it('updates and clears variant desi and rejects invalid formats', async () => {
    const updated = await http()
      .patch(`/api/v1/products/${productA}/variants/${variantA}`)
      .set(bearer(tokenA))
      .send({ desi: '5.75' })
      .expect(200);
    expect(updated.body.data.desi).toBe('5.75');

    const cleared = await http()
      .patch(`/api/v1/products/${productA}/variants/${variantA}`)
      .set(bearer(tokenA))
      .send({ desi: null })
      .expect(200);
    expect(cleared.body.data.desi).toBeNull();

    await http()
      .patch(`/api/v1/products/${productA}/variants/${variantA}`)
      .set(bearer(tokenA))
      .send({ desi: '-1' })
      .expect(422);

    await http()
      .patch(`/api/v1/products/${productA}/variants/${variantA}`)
      .set(bearer(tokenA))
      .send({ desi: '1.234' })
      .expect(422);
  });

  it('manages cost profiles, shipping brackets, effective resolution and tenant isolation', async () => {
    // 1. No profile yet -> effective returns default
    const fallback = await http()
      .get(
        `/api/v1/profit/cost-profiles/effective?company_id=${companyA}&channel=trendyol`,
      )
      .set(bearer(tokenA))
      .expect(200);
    expect(fallback.body.data.source).toBe('default');
    expect(fallback.body.data.profile.commissionPct).toBe('15.00');

    // 2. Duplicate maxDesi rejected
    await http()
      .post('/api/v1/profit/cost-profiles')
      .set(bearer(tokenA))
      .send({
        companyId: companyA,
        channel: 'trendyol',
        commissionPct: '18.00',
        shippingBrackets: [
          { maxDesi: '5', amount: '60.00' },
          { maxDesi: '5.00', amount: '70.00' },
        ],
      })
      .expect(422);

    // 3. Create v1 (earlier) and v2 (later)
    const v1Date = '2026-01-01T00:00:00.000Z';
    const v2Date = '2026-06-01T00:00:00.000Z';

    const p1 = (
      await http()
        .post('/api/v1/profit/cost-profiles')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          channel: 'trendyol',
          validFrom: v1Date,
          commissionPct: '16.50',
          transactionFee: '5.00',
          packagingFee: '3.00',
          shippingBrackets: [
            { maxDesi: '10', amount: '95.00' },
            { maxDesi: '2', amount: '55.00' },
          ],
        })
        .expect(201)
    ).body.data as {
      id: string;
      commissionPct: string;
      shippingBrackets: { maxDesi: string; amount: string }[];
    };
    expect(p1.commissionPct).toBe('16.50');
    expect(p1.shippingBrackets.map((b) => b.maxDesi)).toEqual(['2.00', '10.00']);

    // Duplicate (company, channel, validFrom) -> 409
    await http()
      .post('/api/v1/profit/cost-profiles')
      .set(bearer(tokenA))
      .send({
        companyId: companyA,
        channel: 'trendyol',
        validFrom: v1Date,
        commissionPct: '17.00',
      })
      .expect(409);

    const p2 = (
      await http()
        .post('/api/v1/profit/cost-profiles')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          channel: 'trendyol',
          validFrom: v2Date,
          commissionPct: '20.00',
        })
        .expect(201)
    ).body.data as { id: string };

    // Effective at March -> p1; at July -> p2
    const effMar = await http()
      .get(
        `/api/v1/profit/cost-profiles/effective?company_id=${companyA}&channel=trendyol&as_of=2026-03-01T00:00:00.000Z`,
      )
      .set(bearer(tokenA))
      .expect(200);
    expect(effMar.body.data.source).toBe('profile');
    expect(effMar.body.data.profile.id).toBe(p1.id);

    const effJul = await http()
      .get(
        `/api/v1/profit/cost-profiles/effective?company_id=${companyA}&channel=trendyol&as_of=2026-07-01T00:00:00.000Z`,
      )
      .set(bearer(tokenA))
      .expect(200);
    expect(effJul.body.data.profile.id).toBe(p2.id);

    // Update p1 + replace brackets
    const upd = await http()
      .patch(`/api/v1/profit/cost-profiles/${p1.id}`)
      .set(bearer(tokenA))
      .send({
        commissionPct: '17.25',
        shippingBrackets: [{ maxDesi: '5', amount: '75.00' }],
      })
      .expect(200);
    expect(upd.body.data.commissionPct).toBe('17.25');
    expect(upd.body.data.shippingBrackets).toHaveLength(1);
    expect(upd.body.data.shippingBrackets[0].amount).toBe('75.00');

    // Tenant B isolation: cannot list, read effective, patch, or delete Tenant A's profiles
    const listB = await http()
      .get('/api/v1/profit/cost-profiles')
      .set(bearer(tokenB))
      .expect(200);
    expect(listB.body.data).toEqual([]);

    await http()
      .get(
        `/api/v1/profit/cost-profiles/effective?company_id=${companyA}&channel=trendyol`,
      )
      .set(bearer(tokenB))
      .expect(404);

    await http()
      .patch(`/api/v1/profit/cost-profiles/${p1.id}`)
      .set(bearer(tokenB))
      .send({ commissionPct: '1.00' })
      .expect(404);

    await http()
      .delete(`/api/v1/profit/cost-profiles/${p1.id}`)
      .set(bearer(tokenB))
      .expect(404);

    // Soft-delete p2 -> effective at July falls back to p1
    await http()
      .delete(`/api/v1/profit/cost-profiles/${p2.id}`)
      .set(bearer(tokenA))
      .expect(204);

    const effJulAfter = await http()
      .get(
        `/api/v1/profit/cost-profiles/effective?company_id=${companyA}&channel=trendyol&as_of=2026-07-01T00:00:00.000Z`,
      )
      .set(bearer(tokenA))
      .expect(200);
    expect(effJulAfter.body.data.profile.id).toBe(p1.id);
  });

  it('manages category commissions with date-range validation and tenant isolation', async () => {
    // Invalid date range
    await http()
      .post('/api/v1/profit/category-commissions')
      .set(bearer(tokenA))
      .send({
        channel: 'trendyol',
        categoryId: categoryA,
        rate: '12.50',
        validFrom: '2026-06-01T00:00:00.000Z',
        validTo: '2026-05-01T00:00:00.000Z',
      })
      .expect(422);

    const created = (
      await http()
        .post('/api/v1/profit/category-commissions')
        .set(bearer(tokenA))
        .send({
          channel: 'trendyol',
          categoryId: categoryA,
          rate: '12.50',
          validFrom: '2026-01-01T00:00:00.000Z',
          validTo: '2026-12-31T23:59:59.000Z',
        })
        .expect(201)
    ).body.data as { id: string; rate: string };
    expect(created.rate).toBe('12.50');

    // Duplicate -> 409
    await http()
      .post('/api/v1/profit/category-commissions')
      .set(bearer(tokenA))
      .send({
        channel: 'trendyol',
        categoryId: categoryA,
        rate: '14.00',
        validFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(409);

    // Tenant B cannot see or touch it
    const listB = await http()
      .get('/api/v1/profit/category-commissions')
      .set(bearer(tokenB))
      .expect(200);
    expect(listB.body.data).toEqual([]);

    await http()
      .patch(`/api/v1/profit/category-commissions/${created.id}`)
      .set(bearer(tokenB))
      .send({ rate: '9.00' })
      .expect(404);

    // Update & delete by Tenant A
    const upd = await http()
      .patch(`/api/v1/profit/category-commissions/${created.id}`)
      .set(bearer(tokenA))
      .send({ rate: '11.00', validTo: null })
      .expect(200);
    expect(upd.body.data.rate).toBe('11.00');
    expect(upd.body.data.validTo).toBeNull();

    await http()
      .delete(`/api/v1/profit/category-commissions/${created.id}`)
      .set(bearer(tokenA))
      .expect(204);
  });

  it('upserts and deletes listing cost overrides preserving explicit zero vs null', async () => {
    const created = (
      await http()
        .put('/api/v1/profit/listing-overrides')
        .set(bearer(tokenA))
        .send({
          variantId: variantA,
          channel: 'trendyol',
          commissionPct: '0',
          shipping: '45.00',
        })
        .expect(200)
    ).body.data as {
      id: string;
      commissionPct: string | null;
      shipping: string | null;
      packaging: string | null;
    };
    expect(created.commissionPct).toBe('0.00');
    expect(created.shipping).toBe('45.00');
    expect(created.packaging).toBeNull();

    // Upsert updates existing row, clearing shipping to null
    const updated = (
      await http()
        .put('/api/v1/profit/listing-overrides')
        .set(bearer(tokenA))
        .send({
          variantId: variantA,
          channel: 'trendyol',
          shipping: null,
          packaging: '4.50',
        })
        .expect(200)
    ).body.data as {
      id: string;
      commissionPct: string | null;
      shipping: string | null;
      packaging: string | null;
    };
    expect(updated.id).toBe(created.id);
    expect(updated.commissionPct).toBe('0.00');
    expect(updated.shipping).toBeNull();
    expect(updated.packaging).toBe('4.50');

    // Tenant B isolation
    await http()
      .put('/api/v1/profit/listing-overrides')
      .set(bearer(tokenB))
      .send({ variantId: variantA, channel: 'trendyol', shipping: '10.00' })
      .expect(404);

    await http()
      .delete(`/api/v1/profit/listing-overrides/${created.id}`)
      .set(bearer(tokenB))
      .expect(404);

    // Unauthenticated -> 401
    await http().get('/api/v1/profit/listing-overrides').expect(401);

    // Delete by Tenant A
    await http()
      .delete(`/api/v1/profit/listing-overrides/${created.id}`)
      .set(bearer(tokenA))
      .expect(204);
  });

  it('rejects null on non-nullable fields, enforces RBAC, hides cross-company IDs and blocks inactive companies', async () => {
    // 1. Non-nullable optional DTO fields reject explicit null (422, never 1970 or 500)
    const prof = (
      await http()
        .post('/api/v1/profit/cost-profiles')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          channel: 'hepsiburada',
          commissionPct: '14.00',
        })
        .expect(201)
    ).body.data as { id: string };

    await http()
      .patch(`/api/v1/profit/cost-profiles/${prof.id}`)
      .set(bearer(tokenA))
      .send({ validFrom: null })
      .expect(422);

    await http()
      .patch(`/api/v1/profit/cost-profiles/${prof.id}`)
      .set(bearer(tokenA))
      .send({ commissionPct: null })
      .expect(422);

    // 2. Second company in Tenant A + company-scoped operations & viewer users
    const companyA2 = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: 'İkinci Firma A.Ş.',
          taxNumber: uniqueVkn(),
          taxOffice: 'Beşiktaş',
          addressLine: 'Barbaros Blv. 2',
          district: 'Beşiktaş',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data as { id: string };

    const tenantA = claims(tokenA).tid;
    const opsRole = await systemRoleId(tenantA, 'operations');
    const viewerRole = await systemRoleId(tenantA, 'viewer');
    const hash = await hashPassword(PASSWORD);

    const opsEmail = `ops-${run}@test.local`;
    const viewerEmail = `view-${run}@test.local`;
    const opsUserId = await seedMember({
      email: opsEmail,
      name: 'Operasyon',
      passwordHash: hash,
      memberships: [{ tenantId: tenantA }],
      lastTenantId: tenantA,
    });
    const viewerUserId = await seedMember({
      email: viewerEmail,
      name: 'İzleyici',
      passwordHash: hash,
      memberships: [{ tenantId: tenantA }],
      lastTenantId: tenantA,
    });

    const pool = ownerPool();
    try {
      await pool.query(
        `INSERT INTO user_company_roles (tenant_id, user_id, company_id, role_id)
         VALUES ($1, $2, $3, $4), ($1, $5, $6, $7)`,
        [
          tenantA,
          opsUserId,
          companyA2.id,
          opsRole,
          viewerUserId,
          companyA,
          viewerRole,
        ],
      );
    } finally {
      await pool.end();
    }

    const login = async (email: string) =>
      (
        await http()
          .post('/api/v1/auth/login')
          .send({ email, password: PASSWORD })
          .expect(200)
      ).body.data.accessToken as string;

    const opsToken = await login(opsEmail);
    const viewerToken = await login(viewerEmail);

    // Viewer cannot write cost profile (403)
    await http()
      .post('/api/v1/profit/cost-profiles')
      .set(bearer(viewerToken))
      .send({ companyId: companyA, channel: 'n11', commissionPct: '10.00' })
      .expect(403);

    // Single-company operations user cannot write tenant-wide category commissions (403)
    await http()
      .post('/api/v1/profit/category-commissions')
      .set(bearer(opsToken))
      .send({ channel: 'trendyol', categoryId: categoryA, rate: '12.00' })
      .expect(403);

    // Cross-company ID probing inside same tenant returns identical 404 message as missing ID
    const foreignRes = await http()
      .patch(`/api/v1/profit/cost-profiles/${prof.id}`)
      .set(bearer(opsToken))
      .send({ commissionPct: '11.00' })
      .expect(404);
    const missingRes = await http()
      .patch(`/api/v1/profit/cost-profiles/${randomUUID()}`)
      .set(bearer(opsToken))
      .send({ commissionPct: '11.00' })
      .expect(404);
    expect(foreignRes.body.error.message).toBe(missingRes.body.error.message);

    // Inactive company blocks writes (409 COMPANY_INACTIVE)
    await http()
      .post(`/api/v1/companies/${companyA2.id}/deactivate`)
      .set(bearer(tokenA))
      .expect(200);

    const inactiveRes = await http()
      .post('/api/v1/profit/cost-profiles')
      .set(bearer(tokenA))
      .send({ companyId: companyA2.id, channel: 'trendyol', commissionPct: '12.00' })
      .expect(409);
    expect(inactiveRes.body.error.code).toBe('COMPANY_INACTIVE');
  });

  it('computes product forecast, order profit (with approved return) and grouped profit report (PRF-02)', async () => {
    // Set variant desi = 1.50, purchaseCost = 100.00 TRY, list price = 250.00 TRY
    await http()
      .patch(`/api/v1/products/${productA}/variants/${variantA}`)
      .set(bearer(tokenA))
      .send({ desi: '1.50' })
      .expect(200);

    await http()
      .put(`/api/v1/products/${productA}/variants/${variantA}/cost`)
      .set(bearer(tokenA))
      .send({ amount: '100.00', currency: 'TRY' })
      .expect(200);

    await http()
      .put(`/api/v1/products/${productA}/variants/${variantA}/prices/list`)
      .set(bearer(tokenA))
      .send({ amount: '250.00', currency: 'TRY' })
      .expect(200);

    // Create manual channel cost profile: 10% comm, 5 txn, 30 shipping (<=2 desi), 25 return ship, 3 pack
    await http()
      .post('/api/v1/profit/cost-profiles')
      .set(bearer(tokenA))
      .send({
        companyId: companyA,
        channel: 'manual',
        validFrom: '2026-01-01T00:00:00.000Z',
        commissionPct: '10.00',
        transactionFee: '5.00',
        returnRatePct: '5.00',
        returnShippingFee: '25.00',
        packagingFee: '3.00',
        shippingBrackets: [{ maxDesi: '2.00', amount: '30.00' }],
      })
      .expect(201);

    // 1. Product forecast profit
    const forecast = await http()
      .get(`/api/v1/profit/products/${variantA}?channel=manual`)
      .set(bearer(tokenA))
      .expect(200);
    expect(forecast.body.data.salePrice).toBe('250.00');
    expect(forecast.body.data.purchaseCost).toBe('100.00');
    expect(forecast.body.data.missingCost).toBe(false);
    // 250 - (comm 25 + txn 5 + ship 30 + expRet 1.25 + pack 3 + cost 100) = 85.75
    expect(forecast.body.data.result.netProfit).toBe('85.75');

    // 2. Manual order: 2 units @ 250.00 = 500.00
    const orderId = (
      await http()
        .post('/api/v1/orders')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          currency: 'TRY',
          orderedAt: '2026-12-10T10:00:00.000Z',
          items: [{ variantId: variantA, quantity: 2, unitPrice: '250.00' }],
        })
        .expect(201)
    ).body.data.id as string;

    // 500 - (comm 50 + txn 10 + ship 60 + pack 6 + cost 200) = 174.00
    const orderProfit = await http()
      .get(`/api/v1/profit/orders/${orderId}`)
      .set(bearer(tokenA))
      .expect(200);
    expect(orderProfit.body.data.excluded).toBe(false);
    expect(orderProfit.body.data.netRevenue).toBe('500.00');
    expect(orderProfit.body.data.netProfit).toBe('174.00');
    expect(orderProfit.body.data.commissionEstimated).toBe(true);

    // Tenant B cannot read Tenant A's order or product profit
    await http()
      .get(`/api/v1/profit/orders/${orderId}`)
      .set(bearer(tokenB))
      .expect(404);
    await http()
      .get(`/api/v1/profit/products/${variantA}?channel=manual`)
      .set(bearer(tokenB))
      .expect(404);

    // 3. Profitability report grouped by product & channel
    const report = await http()
      .get('/api/v1/profit/report?from=2026-12-10&to=2026-12-10&group_by=product')
      .set(bearer(tokenA))
      .expect(200);
    expect(report.body.data).toHaveLength(1);
    expect(report.body.data[0].netRevenue).toBe('500.00');
    expect(report.body.data[0].netProfit).toBe('174.00');
    expect(report.body.meta.totals[0].netProfit).toBe('174.00');

    // Tenant B report is empty
    const reportB = await http()
      .get('/api/v1/profit/report?from=2026-12-10&to=2026-12-10&group_by=channel')
      .set(bearer(tokenB))
      .expect(200);
    expect(reportB.body.data).toEqual([]);
  });
});
