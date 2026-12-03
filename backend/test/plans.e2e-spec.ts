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
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
let seq = 0;
function uniqueVkn(): string {
  const prefix = String((Date.now() + seq++) % 1e9).padStart(9, '0');
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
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
      .send({ companyId, name: `Lamba ${run}`, variants: [{ sku: `L-${run}` }] })
      .expect(201);

    expect(await plan(tokenA)).toEqual({
      plan: 'free',
      name: 'Deneme',
      limits: { companies: 1, channelAccounts: 1, products: 100, users: 2 },
      usage: { companies: 1, channelAccounts: 0, products: 1, users: 1 },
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
      await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200)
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
      TenantContext.run(tenantA, () => plans.changePlan('pro', 'sözleşme 2026-12')),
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
        after: { plan: 'pro', reason: 'sözleşme 2026-12', source: 'operator-cli' },
      },
    ]);
    // Same plan again: no change, no second audit row.
    await TenantContext.run(tenantA, () => plans.changePlan('pro', 'tekrar'));
    expect(
      await sql(`SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND module = 'plans'`, [tenantA]),
    ).toHaveLength(1);
  });

  it('falls back to the default limits for an unknown stored plan', async () => {
    await sql(`UPDATE tenants SET plan = 'legacy' WHERE id = $1`, [tenantA]);
    const p = await plan(tokenA);
    expect(p.plan).toBe('free');
    expect(p.limits.products).toBe(100);
  });
});
