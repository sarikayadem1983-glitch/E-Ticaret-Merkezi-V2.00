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

describe('STL-02 Settlement reconciliation engine API (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`rec-a-${run}`, `rec-b-${run}`];
  const password = 'Correct-Horse-9';
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyId: string;

  const ordOk = `TY-OK-${run}`;
  const ordShort = `TY-SHORT-${run}`;
  const ordOpen = `TY-OPEN-${run}`;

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

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}4`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Mutabakat Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Bağdat Cad.',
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
            externalOrderNo: ordOk,
            status: 'delivered',
            currency: 'TRY',
            subtotal: '200.00',
            total: '200.00',
            orderedAt: new Date('2026-12-02T10:00:00.000Z'),
          },
          {
            tenantId: tenantA,
            companyId,
            channel: 'trendyol',
            externalOrderNo: ordShort,
            status: 'delivered',
            currency: 'TRY',
            subtotal: '300.00',
            total: '300.00',
            orderedAt: new Date('2026-12-03T10:00:00.000Z'),
          },
          {
            tenantId: tenantA,
            companyId,
            channel: 'trendyol',
            externalOrderNo: ordOpen,
            status: 'shipped',
            currency: 'TRY',
            subtotal: '100.00',
            total: '100.00',
            orderedAt: new Date('2026-12-04T10:00:00.000Z'),
          },
        ],
      });
    });

    await http()
      .post(`/api/v1/companies/${companyId}/settlements/import`)
      .set(auth())
      .send({
        channel: 'trendyol',
        items: [
          {
            externalSettlementId: `REC-OK-${run}`,
            externalOrderNo: ordOk,
            transactionType: 'sale',
            grossAmount: '200.00',
            commissionAmount: '30.00',
            deductionAmount: '10.00',
            netAmount: '160.00',
            settledAt: '2026-12-05T12:00:00.000Z',
          },
          {
            externalSettlementId: `REC-SHORT-${run}`,
            externalOrderNo: ordShort,
            transactionType: 'sale',
            grossAmount: '300.00',
            commissionAmount: '45.00',
            deductionAmount: '15.00',
            // Expected 240.00, paid 234.75 -> -5.25 underpaid
            netAmount: '234.75',
            settledAt: '2026-12-05T12:00:00.000Z',
          },
          {
            externalSettlementId: `REC-UNMATCHED-${run}`,
            externalOrderNo: `GHOST-${run}`,
            transactionType: 'deduction',
            grossAmount: '0.00',
            commissionAmount: '0.00',
            deductionAmount: '12.50',
            netAmount: '-12.50',
            settledAt: '2026-12-05T12:00:00.000Z',
          },
        ],
      })
      .expect(200);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('computes kurus-accurate reconciliation report, filters discrepancies, and enforces tenant isolation', async () => {
    await http()
      .get(`/api/v1/companies/${companyId}/settlements/reconciliation`)
      .expect(401);

    await http()
      .get(`/api/v1/companies/${companyId}/settlements/reconciliation`)
      .set(auth(tokenB))
      .expect(404);

    const full = (
      await http()
        .get(`/api/v1/companies/${companyId}/settlements/reconciliation`)
        .set(auth())
        .expect(200)
    ).body.data;

    expect(full.rows).toHaveLength(3);
    expect(full.unmatchedSettlements).toHaveLength(1);
    expect(full.summary).toMatchObject({
      orderCount: 3,
      matchedCount: 1,
      underpaidCount: 1,
      overpaidCount: 0,
      unsettledCount: 1,
      unmatchedSettlementCount: 1,
      totalOrderGross: '600.00',
      totalExpectedNet: '400.00',
      totalAwaitingGross: '100.00',
      totalPaidNet: '394.75',
      totalDiscrepancy: '-5.25',
      totalUnmatchedNet: '-12.50',
    });

    const onlyDiff = (
      await http()
        .get(
          `/api/v1/companies/${companyId}/settlements/reconciliation?onlyDiscrepancies=true`,
        )
        .set(auth())
        .expect(200)
    ).body.data;

    expect(onlyDiff.rows).toHaveLength(2);
    expect(
      onlyDiff.rows.every((r: { status: string }) => r.status !== 'matched'),
    ).toBe(true);
  });
});
