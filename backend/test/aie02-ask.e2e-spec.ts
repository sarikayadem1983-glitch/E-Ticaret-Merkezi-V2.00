import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  createTestApp,
  purgeTenants,
  registerOwner,
  seedMember,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

describe('AIE-02 read-only Q&A (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`aie2-a-${run}`, `aie2-b-${run}`];
  const prevLimit = process.env.AI_MONTHLY_REQUEST_LIMIT;
  let tokenA: string;
  let tokenB: string;
  let tokenNoRole: string;
  let companyId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });
  const ask = (body: object, token = tokenA) =>
    http().post('/api/v1/ai-assistant/ask').set(auth(token)).send(body);

  beforeAll(async () => {
    process.env.AI_MONTHLY_REQUEST_LIMIT = '3';
    app = await createTestApp();

    const mk = async (slug: string) =>
      registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: `Owner ${slug}`,
        email: `${slug}@test.local`,
        password: PASSWORD,
      });
    const regA = await mk(slugs[0]);
    tokenA = regA.body.data.accessToken as string;
    tokenB = (await mk(slugs[1])).body.data.accessToken as string;

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}5`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);
    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Soru Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;
    await http()
      .post('/api/v1/products')
      .set(auth())
      .send({
        companyId,
        name: 'Gizli Tenant A Ürünü',
        variants: [
          { sku: `AIE2-${run}`, prices: [{ channel: 'list', amount: '10.00', currency: 'TRY' }] },
        ],
      })
      .expect(201);

    const tenantId = (
      await http().get('/api/v1/auth/me').set(auth()).expect(200)
    ).body.data.tenantId as string;
    const email = `norole-${run}@test.local`;
    await seedMember({
      email,
      name: 'Rolsüz',
      passwordHash: await hash(PASSWORD),
      memberships: [{ tenantId }],
      lastTenantId: tenantId,
    });
    tokenNoRole = (
      await http()
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    if (prevLimit === undefined) delete process.env.AI_MONTHLY_REQUEST_LIMIT;
    else process.env.AI_MONTHLY_REQUEST_LIMIT = prevLimit;
  });

  it('rejects unauthenticated requests', async () => {
    await http().post('/api/v1/ai-assistant/ask').send({ question: 'Stoksuz?' }).expect(401);
  });

  it('rejects a member without stock permission', async () => {
    await ask({ question: 'Kaç ürün stoksuz?' }, tokenNoRole).expect(403);
  });

  it('rejects a question longer than 500 characters', async () => {
    await ask({ question: 'a'.repeat(501) }).expect(422);
  });

  it('answers from the real stock summary without exposing raw facts', async () => {
    const res = await ask({ company_id: companyId, question: 'Kaç ürün stoksuz?' }).expect(200);
    expect(res.body.data.answer).toContain('Stoksuz varyant sayısı: 1.');
    expect(res.body.data.provider).toBe('rule');
    expect(res.body.data.facts_used).toBeGreaterThan(0);
    expect(res.body.data).not.toHaveProperty('facts');
  });

  it("does not leak another tenant's company or products", async () => {
    const res = await ask({ company_id: companyId, question: 'Toplam kaç varyant var?' }, tokenB);
    expect([200, 403, 404]).toContain(res.status);
    if (res.status === 200) {
      expect(res.body.data.answer).toContain('Toplam varyant sayısı: 0.');
      expect(JSON.stringify(res.body)).not.toContain('Gizli Tenant A');
    }
  });

  it('returns 403 AI_QUOTA_EXCEEDED once the monthly quota is used up', async () => {
    // Limit is 3; the answering test and the cross-tenant test above used tenant slots.
    for (let i = 0; i < 4; i++) {
      const r = await ask({ question: 'Kritik stok var mı?' });
      if (r.status === 403) {
        expect(r.body.error.code).toBe('AI_QUOTA_EXCEEDED');
        return;
      }
      expect(r.status).toBe(200);
    }
    throw new Error('quota never reached');
  });
});
