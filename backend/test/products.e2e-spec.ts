import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PlansService } from './../src/plans/plans.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

describe('Product entitlements (e2e, FKC-01)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`prod-pv-${run}`, `prod-fk-${run}`];
  let pvToken: string;
  let fkToken: string;
  let fkTenant: string;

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
  const sql = async (text: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      return (await pool.query(text, params)).rows;
    } finally {
      await pool.end();
    }
  };
  const asTenant = <T>(fn: (plans: PlansService) => Promise<T>) =>
    TenantContext.run(fkTenant, () => fn(app.get(PlansService)));

  beforeAll(async () => {
    app = await createTestApp();
    pvToken = await register(slugs[0]);
    fkToken = await register(slugs[1]);
    fkTenant = claims(fkToken).tid;
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('new and existing tenants keep PazarVision and have no FaturaKes Cloud', async () => {
    const res = await http()
      .get('/api/v1/plan')
      .set(bearer(pvToken))
      .expect(200);
    expect(res.body.data.products).toEqual({
      pazarvision: true,
      faturakes: null,
    });
    await http().get('/api/v1/categories').set(bearer(pvToken)).expect(200);
  });

  it('a FaturaKes-only tenant reaches shared endpoints but not PazarVision-only ones', async () => {
    await asTenant((p) => p.changeProduct('faturakes', 'fk-trial', 'e2e'));
    await asTenant((p) => p.changeProduct('pazarvision', 'off', 'e2e'));

    const plan = await http()
      .get('/api/v1/plan')
      .set(bearer(fkToken))
      .expect(200);
    expect(plan.body.data.products.pazarvision).toBe(false);
    expect(plan.body.data.products.faturakes.plan).toBe('fk-trial');
    await http().get('/api/v1/orders').set(bearer(fkToken)).expect(200);

    const denied = await http()
      .get('/api/v1/categories')
      .set(bearer(fkToken))
      .expect(403);
    expect(JSON.stringify(denied.body)).toContain('PRODUCT_NOT_SUBSCRIBED');
    // Order writes stay PazarVision-only even though order reads are shared.
    const write = await http()
      .post('/api/v1/orders')
      .set(bearer(fkToken))
      .send({})
      .expect(403);
    expect(JSON.stringify(write.body)).toContain('PRODUCT_NOT_SUBSCRIBED');
  });

  it('opens e-invoice endpoints to FaturaKes-only and PazarVision-only tenants', async () => {
    // Unknown company: the product guard passes, the handler answers 404.
    const company = randomUUID();
    for (const token of [fkToken, pvToken]) {
      for (const path of [
        `/api/v1/companies/${company}/e-invoices`,
        `/api/v1/companies/${company}/e-invoice-accounts`,
      ]) {
        const res = await http().get(path).set(bearer(token));
        expect(JSON.stringify(res.body)).not.toContain(
          'PRODUCT_NOT_SUBSCRIBED',
        );
        expect(res.status).toBe(404);
      }
    }
  });

  it('takes effect on the next request and fails closed on an unknown stored plan', async () => {
    await sql('UPDATE tenants SET faturakes_plan = $2 WHERE slug = $1', [
      slugs[1],
      'retired',
    ]);
    await http().get('/api/v1/orders').set(bearer(fkToken)).expect(403);
    for (const path of ['e-invoices', 'e-invoice-accounts']) {
      const res = await http()
        .get(`/api/v1/companies/${randomUUID()}/${path}`)
        .set(bearer(fkToken))
        .expect(403);
      expect(JSON.stringify(res.body)).toContain('PRODUCT_NOT_SUBSCRIBED');
    }
    await sql('UPDATE tenants SET faturakes_plan = NULL WHERE slug = $1', [
      slugs[1],
    ]);
  });

  it('audits operator changes and rejects bad input', async () => {
    await asTenant((p) =>
      p.changeProduct('faturakes', 'fk-pro', 'denetim testi'),
    );
    const rows = await sql(
      `SELECT after FROM audit_logs
        WHERE tenant_id = $1 AND module = 'plans' ORDER BY created_at DESC LIMIT 1`,
      [fkTenant],
    );
    expect(rows[0].after).toMatchObject({
      faturakes: 'fk-pro',
    });
    await expect(
      asTenant((p) => p.changeProduct('faturakes', 'gold', 'x')),
    ).rejects.toThrow();
    await expect(
      asTenant((p) => p.changeProduct('other', 'on', 'x')),
    ).rejects.toThrow();
    await expect(
      asTenant((p) => p.changeProduct('pazarvision', 'on', ' ')),
    ).rejects.toThrow();
    // PazarVision is off here: removing FaturaKes would leave no product at all.
    await expect(
      asTenant((p) => p.changeProduct('faturakes', 'none', 'x')),
    ).rejects.toThrow('en az bir ürün');
  });

  it('changes only the tenant in context', async () => {
    await asTenant((p) => p.changeProduct('pazarvision', 'on', 'geri aç'));
    const pv = await sql(
      'SELECT pazarvision_enabled, faturakes_plan FROM tenants WHERE slug = $1',
      [slugs[0]],
    );
    expect(pv[0]).toEqual({ pazarvision_enabled: true, faturakes_plan: null });
  });
});
