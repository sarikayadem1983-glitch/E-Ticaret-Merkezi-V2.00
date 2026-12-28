import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { Prisma } from '../generated/prisma/client.js';
import { SettlementsService } from './settlements.service.js';

const USER: AuthUser = {
  sub: '11111111-1111-4111-8111-111111111111',
  tid: '22222222-2222-4222-8222-222222222222',
  perms: ['orders:read'],
  ver: 1,
};

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';

describe('SettlementsService.reconcile', () => {
  it('keeps unsettled rows when onlyDiscrepancies is true while reporting 0.00 discrepancy and totalAwaitingGross', async () => {
    const t = new Date('2026-12-05T10:00:00.000Z');
    const prisma = {
      company: { findUnique: vi.fn(() => Promise.resolve({ id: COMPANY_ID })) },
      order: {
        findMany: vi.fn(() =>
          Promise.resolve([
            {
              id: 'ord-matched',
              channel: 'trendyol',
              externalOrderNo: 'TY-1',
              status: 'delivered',
              total: new Prisma.Decimal('100.00'),
              channelDiscountTotal: new Prisma.Decimal('0.00'),
              currency: 'TRY',
              orderedAt: t,
            },
            {
              id: 'ord-underpaid',
              channel: 'trendyol',
              externalOrderNo: 'TY-2',
              status: 'delivered',
              total: new Prisma.Decimal('200.00'),
              channelDiscountTotal: new Prisma.Decimal('0.00'),
              currency: 'TRY',
              orderedAt: t,
            },
            {
              id: 'ord-unsettled',
              channel: 'trendyol',
              externalOrderNo: 'TY-3',
              status: 'shipped',
              total: new Prisma.Decimal('350.00'),
              channelDiscountTotal: new Prisma.Decimal('0.00'),
              currency: 'TRY',
              orderedAt: t,
            },
          ]),
        ),
      },
      settlementItem: {
        findMany: vi.fn(() =>
          Promise.resolve([
            {
              id: 's1',
              orderId: 'ord-matched',
              channel: 'trendyol',
              externalSettlementId: 'E1',
              externalOrderNo: 'TY-1',
              transactionType: 'sale',
              grossAmount: new Prisma.Decimal('100.00'),
              commissionAmount: new Prisma.Decimal('10.00'),
              deductionAmount: new Prisma.Decimal('0.00'),
              netAmount: new Prisma.Decimal('90.00'),
              currency: 'TRY',
              settledAt: t,
            },
            {
              id: 's2',
              orderId: 'ord-underpaid',
              channel: 'trendyol',
              externalSettlementId: 'E2',
              externalOrderNo: 'TY-2',
              transactionType: 'sale',
              grossAmount: new Prisma.Decimal('200.00'),
              commissionAmount: new Prisma.Decimal('20.00'),
              deductionAmount: new Prisma.Decimal('0.00'),
              netAmount: new Prisma.Decimal('175.00'),
              currency: 'TRY',
              settledAt: t,
            },
          ]),
        ),
      },
    };
    const access = { assertCompanyPermission: vi.fn(() => Promise.resolve()) };
    const config = { get: vi.fn(() => undefined) };

    const service = new SettlementsService(
      prisma as never,
      access as never,
      {} as never,
      {} as never,
      config as never,
    );

    const res = await service.reconcile(USER, COMPANY_ID, {
      onlyDiscrepancies: true,
    });

    expect(res.data.rows.map((r) => [r.orderId, r.status, r.discrepancy])).toEqual([
      ['ord-underpaid', 'underpaid', '-5.00'],
      ['ord-unsettled', 'unsettled', '0.00'],
    ]);
    expect(res.data.summary).toMatchObject({
      orderCount: 3,
      matchedCount: 1,
      underpaidCount: 1,
      unsettledCount: 1,
      totalOrderGross: '650.00',
      totalAwaitingGross: '350.00',
      totalExpectedNet: '270.00',
      totalPaidNet: '265.00',
      totalDiscrepancy: '-5.00',
    });
  });
});
