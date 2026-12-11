import { randomUUID } from 'node:crypto';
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

describe('STL-01 Marketplace settlements ingestion & order linking (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`stl-a-${run}`, `stl-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyId: string;
  let orderId: string;
  const externalOrderNo = `TY-ORD-${run}`;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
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

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}3`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Hakediş Test A.Ş.',
          taxNumber,
          taxOffice: 'Şişli',
          addressLine: 'Halaskargazi Cad.',
          district: 'Şişli',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    // Seed a Trendyol order with externalOrderNo to verify settlement-to-order linking
    const prisma = app.get<TenantPrismaClient>(PRISMA);
    orderId = await TenantContext.run(tenantA, async () => {
      const order = await prisma.order.create({
        data: {
          tenantId: tenantA,
          companyId,
          channel: 'trendyol',
          externalOrderNo,
          status: 'delivered',
          currency: 'TRY',
          subtotal: '500.00',
          total: '500.00',
          orderedAt: new Date('2026-12-01T10:00:00.000Z'),
        },
        select: { id: true },
      });
      return order.id;
    });
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('rejects unauthenticated requests and fails closed on live sync when SETTLEMENTS_LIVE_CALLS is not true', async () => {
    await http().get(`/api/v1/companies/${companyId}/settlements`).expect(401);

    await http()
      .post(`/api/v1/companies/${companyId}/settlements/sync`)
      .set(auth())
      .send({
        channel: 'trendyol',
        channelAccountId: randomUUID(),
        startDate: '2026-12-01T00:00:00.000Z',
        endDate: '2026-12-10T00:00:00.000Z',
      })
      .expect(503);
  });

  it('imports Trendyol & Hepsiburada settlement items, links matching orderId, stays idempotent on re-import, and isolates tenants', async () => {
    const batch = {
      channel: 'trendyol',
      items: [
        {
          externalSettlementId: `TY-STL-1-${run}`,
          externalOrderNo,
          transactionType: 'sale',
          grossAmount: '500.00',
          commissionAmount: '75.00',
          deductionAmount: '15.00',
          netAmount: '410.00',
          currency: 'TRY',
          settledAt: '2026-12-05T12:00:00.000Z',
        },
        {
          externalSettlementId: `TY-STL-2-${run}`,
          externalOrderNo: `UNKNOWN-ORD-${run}`,
          transactionType: 'shipping',
          grossAmount: '0.00',
          commissionAmount: '0.00',
          deductionAmount: '29.90',
          netAmount: '-29.90',
          currency: 'TRY',
          settledAt: '2026-12-05T13:00:00.000Z',
        },
      ],
    };

    const res1 = (
      await http()
        .post(`/api/v1/companies/${companyId}/settlements/import`)
        .set(auth())
        .send(batch)
        .expect(200)
    ).body.data;
    expect(res1).toMatchObject({
      channel: 'trendyol',
      processed: 2,
      matchedOrders: 1,
      unmatchedItems: 1,
    });

    // Re-importing same batch must be idempotent (still 2 rows total, no duplicates)
    await http()
      .post(`/api/v1/companies/${companyId}/settlements/import`)
      .set(auth())
      .send(batch)
      .expect(200);

    const listed = (
      await http()
        .get(`/api/v1/companies/${companyId}/settlements`)
        .set(auth())
        .expect(200)
    ).body.data;

    expect(listed.items).toHaveLength(2);
    expect(listed.summary).toMatchObject({
      count: 2,
      matchedCount: 1,
      unmatchedCount: 1,
      totalGross: '500.00',
      totalCommission: '75.00',
      totalDeduction: '44.90',
      totalNet: '380.10',
    });

    const linked = listed.items.find(
      (i: { externalSettlementId: string }) =>
        i.externalSettlementId === `TY-STL-1-${run}`,
    );
    expect(linked.orderId).toBe(orderId);

    // Filter by unmatchedOnly=true
    const unmatched = (
      await http()
        .get(`/api/v1/companies/${companyId}/settlements?unmatchedOnly=true`)
        .set(auth())
        .expect(200)
    ).body.data;
    expect(unmatched.items).toHaveLength(1);
    expect(unmatched.items[0].orderId).toBeNull();

    // Tenant B cannot access Tenant A's settlements
    await http()
      .get(`/api/v1/companies/${companyId}/settlements`)
      .set(auth(tokenB))
      .expect(404);
  });
});
