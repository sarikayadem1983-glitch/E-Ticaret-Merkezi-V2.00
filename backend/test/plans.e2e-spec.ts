import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { PlansService } from './../src/plans/plans.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
  seedMember,
  setTenantPlan,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
let seq = 0;
function uniqueVkn(): string {
  const prefix = String((Date.now() + seq++) % 1e9).padStart(9, '0');
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}

async function ownerPoolCount(tid: string) {
  const pool = ownerPool();
  try {
    return await pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM companies WHERE tenant_id = $1 AND is_active',
      [tid],
    );
  } finally {
    await pool.end();
  }
}

describe('Plans (e2e, SUB-01)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`plan-a-${run}`, `plan-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;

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
  const plan = async (token: string) =>
    (await http().get('/api/v1/plan').set(bearer(token)).expect(200)).body.data;
  const sql = async (text: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      return (await pool.query(text, params)).rows;
    } finally {
      await pool.end();
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    tenantA = claims(tokenA).tid;
    // Fixtures default to the unlimited plan; this suite tests the default one.
    for (const slug of slugs) await setTenantPlan(slug, 'free');
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('shows the default plan with its limits and the tenant’s own usage', async () => {
    const companyId = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: `Firma ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id;
    await http()
      .post('/api/v1/products')
      .set(bearer(tokenA))
      .send({
        companyId,
        name: `Lamba ${run}`,
        variants: [{ sku: `L-${run}` }],
      })
      .expect(201);

    expect(await plan(tokenA)).toEqual({
      plan: 'free',
      name: 'Deneme',
      limits: { companies: 1, channelAccounts: 1, products: 100, users: 2 },
      usage: { companies: 1, channelAccounts: 0, products: 1, users: 1 },
      products: { pazarvision: true, faturakes: null },
    });
    // Tenant B sees only its own counts.
    expect((await plan(tokenB)).usage).toEqual({
      companies: 0,
      channelAccounts: 0,
      products: 0,
      users: 1,
    });
  });

  it('needs users:manage', async () => {
    const email = `plan-member-${run}@test.local`;
    await seedMember({
      email,
      name: 'Üye',
      passwordHash: await hash(PASSWORD),
      lastTenantId: tenantA,
      memberships: [{ tenantId: tenantA }],
    });
    const token = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
    await http().get('/api/v1/plan').set(bearer(token)).expect(403);
    await http().get('/api/v1/plan').expect(401);
  });

  it('changes the plan only through the operator path, with an audit row', async () => {
    const plans = app.get(PlansService);
    await expect(
      TenantContext.run(tenantA, () => plans.changePlan('gold', 'test')),
    ).rejects.toThrow('Bilinmeyen plan');
    await expect(
      TenantContext.run(tenantA, () => plans.changePlan('pro', ' ')),
    ).rejects.toThrow('Neden');

    await expect(
      TenantContext.run(tenantA, () =>
        plans.changePlan('pro', 'sözleşme 2026-12'),
      ),
    ).resolves.toEqual({ from: 'free', to: 'pro' });
    expect((await plan(tokenA)).plan).toBe('pro');
    expect((await plan(tokenB)).plan).toBe('free');

    const audit = await sql(
      `SELECT actor_user_id, before, after FROM audit_logs
       WHERE tenant_id = $1 AND module = 'plans' AND entity_id = $1::text`,
      [tenantA],
    );
    expect(audit).toEqual([
      {
        actor_user_id: null,
        before: { plan: 'free' },
        after: {
          plan: 'pro',
          reason: 'sözleşme 2026-12',
          source: 'operator-cli',
        },
      },
    ]);
    // Same plan again: no change, no second audit row.
    await TenantContext.run(tenantA, () => plans.changePlan('pro', 'tekrar'));
    expect(
      await sql(
        `SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND module = 'plans'`,
        [tenantA],
      ),
    ).toHaveLength(1);
  });

  describe('limits (SUB-04)', () => {
    const slug = `plan-c-${run}`;
    let token: string;
    let companyId: string;
    const company = (t: string) =>
      http()
        .post('/api/v1/companies')
        .set(bearer(t))
        .send({
          legalName: `Limit ${seq}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        });
    const refused = (res: request.Response, resource: string) => {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PLAN_LIMIT_REACHED');
      expect(res.body.error.details[0].resource).toBe(resource);
    };

    beforeAll(async () => {
      slugs.push(slug);
      token = await register(slug);
      await setTenantPlan(slug, 'free');
      companyId = (await company(token).expect(201)).body.data.id;
    });

    it('refuses a second company on the free plan, also by reactivation', async () => {
      refused(await company(token), 'companies');
      await setTenantPlan(slug, 'business');
      const second = (await company(token).expect(201)).body.data.id;
      await http()
        .post(`/api/v1/companies/${second}/deactivate`)
        .set(bearer(token))
        .expect(200);
      await setTenantPlan(slug, 'free');
      refused(
        await http()
          .post(`/api/v1/companies/${second}/activate`)
          .set(bearer(token)),
        'companies',
      );
    });

    it('counts pending invitations as user seats', async () => {
      await http()
        .post('/api/v1/invitations')
        .set(bearer(token))
        .send({ email: `lim-1-${run}@test.local`, tenantRole: 'admin' })
        .expect(201);
      refused(
        await http()
          .post('/api/v1/invitations')
          .set(bearer(token))
          .send({ email: `lim-2-${run}@test.local`, tenantRole: 'admin' }),
        'users',
      );
    });

    it('refuses the product over the limit', async () => {
      const tid = claims(token).tid;
      await sql(
        `INSERT INTO products (id, tenant_id, company_id, name, updated_at)
         SELECT gen_random_uuid(), $1, $2, 'Dolgu ' || g, now() FROM generate_series(1, 99) g`,
        [tid, companyId],
      );
      const add = (n: string) =>
        http()
          .post('/api/v1/products')
          .set(bearer(token))
          .send({ companyId, name: n, variants: [{ sku: `${n}-${run}` }] });
      await add('Son').expect(201);
      refused(await add('Fazla'), 'products');
      expect((await plan(token)).usage.products).toBe(100);
    });
  });

  describe('FKC-05: product-aware, race-proof company and user limits', () => {
    const company = (t: string) =>
      http()
        .post('/api/v1/companies')
        .set(bearer(t))
        .send({
          legalName: `Yarış ${seq}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        });
    const statuses = (rs: request.Response[]) => rs.map((r) => r.status).sort();
    const fresh = async (name: string, planCode: string) => {
      const slug = `plan-${name}-${run}`;
      slugs.push(slug);
      const token = await register(slug);
      await setTenantPlan(slug, planCode);
      return { slug, token, tid: claims(token).tid as string };
    };

    it('two or more concurrent company additions cannot both take the last slot', async () => {
      const { token } = await fresh('rc', 'free'); // companies: 1, none yet
      const rs = await Promise.all(Array.from({ length: 6 }, () => company(token)));
      expect(statuses(rs)).toEqual([201, 403, 403, 403, 403, 403]);
      expect(rs.find((r) => r.status === 403)?.body.error.code).toBe('PLAN_LIMIT_REACHED');
    }, 30_000);

    it('two or more concurrent invitations cannot both take the last user seat', async () => {
      const { token } = await fresh('ru', 'free'); // users: 2, the owner holds one
      const rs = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          http()
            .post('/api/v1/invitations')
            .set(bearer(token))
            .send({ email: `race-${i}-${run}@test.local`, tenantRole: 'admin' }),
        ),
      );
      expect(statuses(rs)).toEqual([201, 403, 403, 403, 403, 403]);
    }, 30_000);

    it('FaturaKes-only tenant uses the FaturaKes package; both products use the higher limit', async () => {
      const fk = await fresh('fk', 'business');
      await sql(
        `UPDATE tenants SET pazarvision_enabled = false, faturakes_plan = 'fk-trial' WHERE id = $1`,
        [fk.tid],
      );
      await company(fk.token).expect(201);
      const res = await company(fk.token);
      expect(res.status).toBe(403);
      expect(res.body.error.details[0]).toMatchObject({ resource: 'companies', limit: 1 });
      expect(res.body.error.message).toContain('FaturaKes Deneme');

      // free (1 company) + fk-pro (3 companies) → 3.
      const both = await fresh('fkpv', 'free');
      await sql(`UPDATE tenants SET faturakes_plan = 'fk-pro' WHERE id = $1`, [both.tid]);
      for (let i = 0; i < 3; i++) await company(both.token).expect(201);
      const over = await company(both.token);
      expect(over.status).toBe(403);
      expect(over.body.error.details[0]).toMatchObject({ resource: 'companies', limit: 3, current: 3 });

      // Downgrade keeps what exists and refuses new additions.
      await sql(`UPDATE tenants SET faturakes_plan = 'fk-trial' WHERE id = $1`, [both.tid]);
      expect((await company(both.token)).status).toBe(403);
      const { rows } = await ownerPoolCount(both.tid);
      expect(rows[0].n).toBe(3);
    }, 30_000);
  });

  it('falls back to the default limits for an unknown stored plan', async () => {
    await sql(`UPDATE tenants SET plan = 'legacy' WHERE id = $1`, [tenantA]);
    const p = await plan(tokenA);
    expect(p.plan).toBe('free');
    expect(p.limits.products).toBe(100);
  });
});
