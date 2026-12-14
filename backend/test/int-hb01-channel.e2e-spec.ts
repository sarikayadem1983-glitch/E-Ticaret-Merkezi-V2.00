import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import type {
  ModuleCode,
  ModuleStatus,
} from './../src/plans/modules.catalog.js';
import { PlansService } from './../src/plans/plans.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  ownerPool,
  claims,
  createTestApp,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('INT-HB-01 (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `hb01-${run}`;
  const otherSlug = slug + '-b';
  const credentials = {
    merchantId: randomUUID(),
    username: randomUUID(),
    password: randomUUID(),
    userAgent: randomUUID(),
  };
  let token: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const get = (path: string) =>
    http()
      .get(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${token}` });
  const post = (path: string, body: object) =>
    http()
      .post(`/api/v1/${path}`)
      .set({ Authorization: `Bearer ${token}` })
      .send(body);
  const set = (module: ModuleCode, status: ModuleStatus) =>
    TenantContext.run(tenantId, () =>
      app.get(PlansService).setModule(module, status, 'e2e'),
    );
  const newAccount = (name: string) =>
    post(`companies/${companyId}/channel-accounts`, {
      channel: 'hepsiburada',
      name,
      credentials,
    });
  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) {
      saved[key] = process.env[key];
    }
    process.env.CHANNEL_KEKS = `e2em:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2em';
    app = await createTestApp();
    token = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
    ({ tid: tenantId } = claims(token));
    const tax = '0123456789'
      .split('')
      .map((d) => `333444555${d}`)
      .find(isValidVkn)!;
    companyId = (
      await post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: tax,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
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

  it('keeps credentials encrypted, isolates accounts and gates both jobs', async () => {
    const response = await newAccount('HB').expect(201);
    accountId = response.body.data.id;
    const path = 'companies/' + companyId + '/channel-accounts/' + accountId;
    const detail = await get(path).expect(200);
    const pool = ownerPool();
    try {
      const result = await pool.query(
        'SELECT credentials_ciphertext, credentials_hint FROM channel_accounts WHERE tenant_id=$1 AND id=$2',
        [tenantId, accountId],
      );
      expect(result.rows).toHaveLength(1);
      const encrypted = result.rows[0].credentials_ciphertext as Buffer;
      expect(encrypted.length).toBeGreaterThan(16);
      for (const value of Object.values(credentials)) {
        expect(encrypted.includes(value)).toBe(false);
        expect(
          JSON.stringify([
            response.body,
            detail.body,
            result.rows[0].credentials_hint,
          ]),
        ).not.toContain(value);
      }
    } finally {
      await pool.end();
    }
    const other = await registerOwner(app, {
      tenantName: otherSlug,
      tenantSlug: otherSlug,
      name: 'Diğer',
      email: otherSlug + '@test.local',
      password: 'Correct-Horse-9',
    });
    await http()
      .get('/api/v1/' + path)
      .set({ Authorization: 'Bearer ' + other.body.data.accessToken })
      .expect(404);
    await set('hepsiburada', 'disabled');
    await post(path + '/test-connection', {}).expect(403);
    await newAccount('Kapalı').expect(403);
    for (const route of ['listings-pull', 'catalog-match'])
      await post(path + '/hepsiburada/' + route, {}).expect(403);
  });
});
