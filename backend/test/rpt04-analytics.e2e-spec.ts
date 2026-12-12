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

describe('RPT-04 Advanced analytics API (channel comparison, trend, cohorts) (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`rpt4-a-${run}`, `rpt4-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyId: string;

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

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}6`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Analitik Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const prisma = app.get<TenantPrismaClient>(PRISMA);
    await TenantContext.run(tenantA, async () => {
      await prisma.order.createMany({
        data: [
          {
            tenantId: tenantA,
            companyId,
            channel: 'trendyol',
            externalOrderNo: `A-TY-1-${run}`,
            status: 'delivered',
            currency: 'TRY',
            subtotal: '400.00',
            total: '400.00',
            orderedAt: new Date('2026-10-12T10:00:00.000Z'),
          },
          {
            tenantId: tenantA,
            companyId,
            channel: 'hepsiburada',
            externalOrderNo: `A-HB-1-${run}`,
            status: 'delivered',
            currency: 'TRY',
            subtotal: '600.00',
            total: '600.00',
            orderedAt: new Date('2026-11-12T10:00:00.000Z'),
          },
          {
            tenantId: tenantA,
            companyId,
            channel: 'trendyol',
            externalOrderNo: `A-TY-C-${run}`,
            status: 'cancelled',
            currency: 'TRY',
            subtotal: '999.00',
            total: '999.00',
            orderedAt: new Date('2026-11-13T10:00:00.000Z'),
          },
        ],
      });
    });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('returns channel comparison & trend for tenant A and isolates tenant B', async () => {
    await http()
      .get('/api/v1/reports/analytics?from=2026-10-01&to=2026-11-30')
      .expect(401);

    const resA = (
      await http()
        .get(
          `/api/v1/reports/analytics?from=2026-10-01&to=2026-11-30&granularity=month&company_id=${companyId}`,
        )
        .set(auth())
        .expect(200)
    ).body.data;

    expect(resA.summary.totalOrders).toBe(2);
    expect(resA.summary.activeChannels).toBe(2);
    expect(resA.channels).toHaveLength(2);
    expect(resA.trend).toEqual([
      {
        period: '2026-10',
        currency: 'TRY',
        orders: 1,
        revenue: '400.00',
        growthPct: null,
      },
      {
        period: '2026-11',
        currency: 'TRY',
        orders: 1,
        revenue: '600.00',
        growthPct: '50.00',
      },
    ]);

    // Tenant B sees zero orders (complete isolation)
    const resB = (
      await http()
        .get(
          '/api/v1/reports/analytics?from=2026-10-01&to=2026-11-30&granularity=month',
        )
        .set(auth(tokenB))
        .expect(200)
    ).body.data;
    expect(resB.summary.totalOrders).toBe(0);
  });
});
