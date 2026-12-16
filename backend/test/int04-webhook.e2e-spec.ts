import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('INT-04 webhook (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `int04-${run}`;
  const otherSlug = `${slug}-b`;
  const saved: Record<string, string | undefined> = {};
  const env = {
    CHANNEL_KEKS: `e2em:${randomBytes(32).toString('base64')}`,
    CHANNEL_KEK_ACTIVE: 'e2em',
    PUBLIC_WEBHOOK_BASE_URL: 'https://hooks.test.local',
    WEBHOOK_SECRET: randomBytes(32).toString('base64url'),
    SYNC_LIVE_CALLS: 'false',
  };
  let token: string;
  let otherToken: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const owner = async (name: string) =>
    (
      await registerOwner(app, {
        tenantName: name,
        tenantSlug: name,
        name: 'Sahip',
        email: `${name}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
  const settings = (t: string) =>
    http()
      .get(
        `/api/v1/companies/${companyId}/channel-accounts/${accountId}/webhook`,
      )
      .set(bearer(t));

  beforeAll(async () => {
    for (const [key, value] of Object.entries(env)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createTestApp();
    token = await owner(slug);
    otherToken = await owner(otherSlug);
    ({ tid: tenantId } = claims(token));
    const tax = '0123456789'
      .split('')
      .map((d) => `444555666${d}`)
      .find(isValidVkn)!;
    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(token))
        .send({
          legalName: `Firma ${run}`,
          taxNumber: tax,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id;
    accountId = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(bearer(token))
        .send({
          channel: 'trendyol',
          name: 'TY',
          credentials: {
            supplierId: '12345',
            apiKey: randomUUID(),
            apiSecret: randomUUID(),
          },
        })
        .expect(201)
    ).body.data.id;
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants([slug, otherSlug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('gives the address and key only to the account owner', async () => {
    const res = await settings(token).expect(200);
    expect(res.body.data.url).toBe(
      `https://hooks.test.local/api/hooks/ty/${tenantId}/${accountId}`,
    );
    expect(res.body.data.apiKey.length).toBeGreaterThan(30);
    await settings(otherToken).expect(404);
  });

  it('accepts only the right key, for the right tenant, without queuing while live calls are off', async () => {
    const { apiKey } = (await settings(token).expect(200)).body.data;
    const path = `/api/v1/public/webhooks/ty/${tenantId}/${accountId}`;
    await http().post(path).send({ orderNumber: '1' }).expect(401);
    await http().post(path).set('x-api-key', 'wrong').send({}).expect(401);
    await http()
      .post(`/api/v1/public/webhooks/ty/${claims(otherToken).tid}/${accountId}`)
      .set('x-api-key', apiKey)
      .expect(401);
    await http()
      .post(path)
      .set('x-api-key', apiKey)
      .send({ anything: 'ignored', nested: { a: 1 } })
      .expect(200);
    const pool = ownerPool();
    try {
      const jobs = await pool.query(
        'SELECT 1 FROM sync_jobs WHERE tenant_id=$1',
        [tenantId],
      );
      expect(jobs.rowCount).toBe(0);
    } finally {
      await pool.end();
    }
  });

  it('does not exist without configuration', async () => {
    delete process.env.WEBHOOK_SECRET;
    await http()
      .post(`/api/v1/public/webhooks/ty/${tenantId}/${accountId}`)
      .expect(404);
    process.env.WEBHOOK_SECRET = env.WEBHOOK_SECRET;
  });
});
