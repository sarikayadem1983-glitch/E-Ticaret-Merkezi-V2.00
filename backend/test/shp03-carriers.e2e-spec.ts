import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from '../src/database/prisma.service.js';
import { TenantContext } from '../src/tenancy/tenant-context.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

describe('SHP-03 Contracted cargo carriers API (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`shp3-a-${run}`, `shp3-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyId: string;
  let orderId: string;
  let orderNoTrackingId: string;
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) {
      saved[key] = process.env[key];
    }
    const k1 = randomBytes(32).toString('base64');
    process.env.CHANNEL_KEKS = `e2e1:${k1}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2e1';
    app = await createTestApp();
    const regA = await registerOwner(app, {
      tenantName: slugs[0],
      tenantSlug: slugs[0],
      name: 'Owner A',
      email: `${slugs[0]}@test.local`,
      password,
    });
    tokenA = regA.body.data.accessToken as string;
    tenantA = (
      await http().get('/api/v1/auth/me').set(auth()).expect(200)
    ).body.data.tenantId as string;

    const regB = await registerOwner(app, {
      tenantName: slugs[1],
      tenantSlug: slugs[1],
      name: 'Owner B',
      email: `${slugs[1]}@test.local`,
      password,
    });
    tokenB = regB.body.data.accessToken as string;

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
          legalName: 'Kargo Test A.Ş.',
          taxNumber,
          taxOffice: 'Beşiktaş',
          addressLine: 'Barbaros Blv.',
          district: 'Beşiktaş',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const prisma = app.get<TenantPrismaClient>(PRISMA);
    await TenantContext.run(tenantA, async () => {
      const o1 = await prisma.order.create({
        data: {
          tenantId: tenantA,
          companyId,
          channel: 'trendyol',
          externalOrderNo: `SHP3-1-${run}`,
          status: 'shipped',
          currency: 'TRY',
          subtotal: '250.00',
          total: '250.00',
          orderedAt: new Date('2026-12-05T10:00:00.000Z'),
          cargoProvider: 'Yurtiçi Kargo',
          trackingNo: `YK-${run}`,
        },
        select: { id: true },
      });
      orderId = o1.id;

      const o2 = await prisma.order.create({
        data: {
          tenantId: tenantA,
          companyId,
          channel: 'trendyol',
          externalOrderNo: `SHP3-2-${run}`,
          status: 'created',
          currency: 'TRY',
          subtotal: '100.00',
          total: '100.00',
          orderedAt: new Date('2026-12-05T11:00:00.000Z'),
        },
        select: { id: true },
      });
      orderNoTrackingId = o2.id;
    });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('exposes Yurtiçi & Aras carrier definitions, stores encrypted carrier credentials via INT-01, masks secrets, and fails closed on live tracking', async () => {
    await http().get('/api/v1/carriers').expect(401);

    const defs = (
      await http().get('/api/v1/carriers').set(auth()).expect(200)
    ).body.data as Array<{ code: string; name: string }>;
    expect(defs.map((d) => d.code)).toEqual(
      expect.arrayContaining(['yurtici-kargo', 'aras-kargo']),
    );

    // Store Yurtiçi Kargo & Aras Kargo accounts via INT-01 ChannelAccount (envelope-encrypted)
    const yurtici = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(auth())
        .send({
          channel: 'yurtici-kargo',
          name: 'Yurtiçi Ana Hesap',
          credentials: { username: 'yk_user_1234', password: 'super-secret-password' },
        })
        .expect(201)
    ).body.data;
    expect(yurtici.channel).toBe('yurtici-kargo');
    expect(yurtici.credentials.password).toBe('••••');

    const aras = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(auth())
        .send({
          channel: 'aras-kargo',
          name: 'Aras Ana Hesap',
          credentials: {
            username: 'aras_user',
            password: 'aras-secret-password',
            customerCode: 'CUST-99',
          },
        })
        .expect(201)
    ).body.data;
    expect(aras.channel).toBe('aras-kargo');
    expect(aras.credentials.password).toBe('••••');

    // Carrier accounts endpoint lists both active carriers without secrets
    const accounts = (
      await http()
        .get(`/api/v1/companies/${companyId}/carrier-accounts`)
        .set(auth())
        .expect(200)
    ).body.data as Array<{ id: string; channel: string }>;
    expect(accounts.map((a) => a.channel)).toEqual(
      expect.arrayContaining(['yurtici-kargo', 'aras-kargo']),
    );

    // Order without trackingNo -> 422 NO_TRACKING_NO
    await http()
      .get(
        `/api/v1/orders/${orderNoTrackingId}/shipment-tracking?carrierAccountId=${yurtici.id}`,
      )
      .set(auth())
      .expect(422);

    // Order with trackingNo fails closed when CARRIER_LIVE_CALLS is not true -> 503
    await http()
      .get(
        `/api/v1/orders/${orderId}/shipment-tracking?carrierAccountId=${yurtici.id}`,
      )
      .set(auth())
      .expect(503);

    // Tenant B cannot track Tenant A's order -> 404
    await http()
      .get(
        `/api/v1/orders/${orderId}/shipment-tracking?carrierAccountId=${yurtici.id}`,
      )
      .set(auth(tokenB))
      .expect(404);
  });
});
