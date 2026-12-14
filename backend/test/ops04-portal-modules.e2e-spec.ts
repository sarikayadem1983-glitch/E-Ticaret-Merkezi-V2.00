import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChannelsService } from './../src/channels/channels.service.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import type {
  ModuleCode,
  ModuleStatus,
} from './../src/plans/modules.catalog.js';
import { PlansService } from './../src/plans/plans.service.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  appPool,
  claims,
  createTestApp,
  purgeTenants,
  registerOwner,
} from './helpers.js';

describe('OPS-04 portals switched per store (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `ops04m-${run}`;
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
      channel: 'trendyol',
      name,
      credentials: {
        supplierId: '987652',
        apiKey: 'ak-ops04-abcdefgh-1111',
        apiSecret: 'as-ops04-zyxwvuts-2222',
      },
    });
  const waitingClaims = () =>
    get(
      `companies/${companyId}/channel-accounts/${accountId}/trendyol/claims/waiting`,
    );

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
    await purgeTenants([slug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('a store with no portal rows works as before', async () => {
    await get('products').expect(200);
    accountId = (await newAccount(`TY ${run}`).expect(201)).body.data.id;
    // Open portal: the request gets as far as the live-call switch.
    await waitingClaims().expect(422);
  });

  it('closing a marketplace portal closes only that portal, at once', async () => {
    await set('trendyol', 'disabled');
    const refused = await waitingClaims().expect(403);
    expect(refused.body.error.code).toBe('PRODUCT_NOT_SUBSCRIBED');
    await newAccount(`TY2 ${run}`).expect(403);
    await get('products').expect(200);
  });

  it('closing the panel leaves the e-invoice portal usable', async () => {
    await set('efatura', 'active');
    await set('panel', 'disabled');
    await get('products').expect(403);
    await get('users').expect(200);
    await get(`companies/${companyId}/e-invoices`).expect(200);
  });

  it('closing the marketplace portal stops every call to it', async () => {
    await set('panel', 'active');
    await set('trendyol', 'disabled');
    // Every marketplace call takes its credentials from here.
    await expect(
      TenantContext.run(tenantId, () =>
        app.get(ChannelsService).credentialsFor(companyId, accountId),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('closing the e-invoice portal closes e-invoicing only', async () => {
    await set('efatura', 'disabled');
    await get(`companies/${companyId}/e-invoices`).expect(403);
    await get(`companies/${companyId}/e-invoice-accounts`).expect(403);
    await get('products').expect(200);
    await set('efatura', 'active');
  });

  it('refuses to close the last open portal', async () => {
    await set('efatura', 'disabled');
    await expect(set('panel', 'disabled')).rejects.toThrow(/en az bir/i);
    await set('efatura', 'active');
  });

  it('refuses a product switch that a portal setting would override', async () => {
    const change = (product: string, value: string) =>
      TenantContext.run(tenantId, () =>
        app.get(PlansService).changeProduct(product, value, 'e2e'),
      );
    await expect(change('pazarvision', 'off')).rejects.toThrow(/portal/i);
  });

  it('opening the portals again restores access', async () => {
    await set('panel', 'active');
    await set('trendyol', 'active');
    await get('products').expect(200);
    await waitingClaims().expect(422);
  });

  it('records every change and never deletes a portal row', async () => {
    const log = await get('audit-logs').expect(200);
    expect(JSON.stringify(log.body)).toContain('TenantModule');
    const pool = appPool();
    try {
      await expect(pool.query('DELETE FROM tenant_modules')).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });
});
