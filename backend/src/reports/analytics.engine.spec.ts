import { describe, expect, it } from 'vitest';
import { buildAdvancedAnalytics } from './analytics.engine.js';

describe('buildAdvancedAnalytics (RPT-04)', () => {
  it('computes channel comparison, trend growth %, customer cohorts, and ignores cancelled orders', () => {
    const report = buildAdvancedAnalytics(
      [
        {
          id: 'o1',
          channel: 'trendyol',
          status: 'delivered',
          currency: 'TRY',
          total: '200.00',
          orderedAt: new Date('2026-10-10T10:00:00Z'),
          customerId: 'c1',
        },
        {
          id: 'o2',
          channel: 'hepsiburada',
          status: 'delivered',
          currency: 'TRY',
          total: '300.00',
          orderedAt: new Date('2026-10-15T10:00:00Z'),
          customerId: 'c2',
        },
        {
          id: 'o3',
          channel: 'trendyol',
          status: 'returned',
          currency: 'TRY',
          total: '100.00',
          orderedAt: new Date('2026-11-05T10:00:00Z'),
          customerId: 'c1',
        },
        {
          id: 'o4',
          channel: 'trendyol',
          status: 'cancelled',
          currency: 'TRY',
          total: '999.00',
          orderedAt: new Date('2026-11-06T10:00:00Z'),
          customerId: 'c3',
        },
      ],
      'month',
    );

    expect(report.summary.totalOrders).toBe(3);
    expect(report.summary.returnedOrders).toBe(1);
    expect(report.summary.activeChannels).toBe(2);
    expect(report.summary.identifiedCustomers).toBe(2);
    expect(report.summary.repeatCustomers).toBe(1);
    expect(report.summary.repeatCustomerRatePct).toBe('50.00');

    const ty = report.channels.find((c) => c.channel === 'trendyol')!;
    const hb = report.channels.find((c) => c.channel === 'hepsiburada')!;
    expect(ty).toMatchObject({
      orders: 2,
      returnedOrders: 1,
      returnRatePct: '50.00',
      revenue: '300.00',
      averageOrderValue: '150.00',
      revenueSharePct: '50.00',
    });
    expect(hb).toMatchObject({
      orders: 1,
      revenue: '300.00',
      revenueSharePct: '50.00',
    });

    // Trend: Oct 500.00 -> Nov 100.00 (-80.00%)
    expect(report.trend).toEqual([
      {
        period: '2026-10',
        currency: 'TRY',
        orders: 2,
        revenue: '500.00',
        growthPct: null,
      },
      {
        period: '2026-11',
        currency: 'TRY',
        orders: 1,
        revenue: '100.00',
        growthPct: '-80.00',
      },
    ]);

    // Cohort 2026-10: 2 customers (c1, c2); in offset 1 (2026-11) c1 returned -> 50% retention
    expect(report.cohorts).toEqual([
      {
        cohortMonth: '2026-10',
        cohortSize: 2,
        repeatCustomers: 1,
        repeatRatePct: '50.00',
        retention: [
          { monthOffset: 0, activeCustomers: 2, retentionPct: '100.00' },
          { monthOffset: 1, activeCustomers: 1, retentionPct: '50.00' },
        ],
      },
    ]);
  });
});
