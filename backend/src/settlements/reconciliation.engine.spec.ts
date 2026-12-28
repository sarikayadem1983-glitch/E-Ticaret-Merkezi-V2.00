import { describe, expect, it } from 'vitest';
import { reconcileSettlements } from './reconciliation.engine.js';

describe('reconcileSettlements (STL-02)', () => {
  const t = new Date('2026-12-05T10:00:00.000Z');

  it('reconciles exact match, 1-kurus underpayment, overpayment, unsettled order, and unmatched settlement', () => {
    const report = reconcileSettlements(
      [
        {
          id: 'ord-1',
          channel: 'trendyol',
          externalOrderNo: 'TY-1',
          status: 'delivered',
          total: '500.00',
          channelDiscountTotal: '0.00',
          currency: 'TRY',
          orderedAt: t,
        },
        {
          id: 'ord-2',
          channel: 'trendyol',
          externalOrderNo: 'TY-2',
          status: 'delivered',
          total: '199.90',
          channelDiscountTotal: '10.10',
          currency: 'TRY',
          orderedAt: t,
        },
        {
          id: 'ord-3',
          channel: 'hepsiburada',
          externalOrderNo: 'HB-3',
          status: 'delivered',
          total: '300.00',
          channelDiscountTotal: '0.00',
          currency: 'TRY',
          orderedAt: t,
        },
        {
          id: 'ord-4',
          channel: 'trendyol',
          externalOrderNo: 'TY-4',
          status: 'shipped',
          total: '150.00',
          channelDiscountTotal: '0.00',
          currency: 'TRY',
          orderedAt: t,
        },
      ],
      [
        // ord-1: 500.00 - 75.00 - 15.00 = 410.00 exact match (split across 2 rows)
        {
          id: 'stl-1a',
          orderId: 'ord-1',
          channel: 'trendyol',
          externalSettlementId: 'S1A',
          externalOrderNo: 'TY-1',
          transactionType: 'sale',
          grossAmount: '500.00',
          commissionAmount: '75.00',
          deductionAmount: '0.00',
          netAmount: '425.00',
          currency: 'TRY',
          settledAt: t,
        },
        {
          id: 'stl-1b',
          orderId: 'ord-1',
          channel: 'trendyol',
          externalSettlementId: 'S1B',
          externalOrderNo: 'TY-1',
          transactionType: 'shipping',
          grossAmount: '0.00',
          commissionAmount: '0.00',
          deductionAmount: '15.00',
          netAmount: '-15.00',
          currency: 'TRY',
          settledAt: t,
        },
        // ord-2: orderGross = 199.90 + 10.10 = 210.00; expected = 210 - 31.50 - 0 = 178.50; paid = 178.49 -> -0.01 kurus underpaid
        {
          id: 'stl-2',
          orderId: 'ord-2',
          channel: 'trendyol',
          externalSettlementId: 'S2',
          externalOrderNo: 'TY-2',
          transactionType: 'sale',
          grossAmount: '210.00',
          commissionAmount: '31.50',
          deductionAmount: '0.00',
          netAmount: '178.49',
          currency: 'TRY',
          settledAt: t,
        },
        // ord-3: expected = 300 - 45 - 10 = 245.00; paid = 250.00 -> +5.00 overpaid
        {
          id: 'stl-3',
          orderId: 'ord-3',
          channel: 'hepsiburada',
          externalSettlementId: 'S3',
          externalOrderNo: 'HB-3',
          transactionType: 'sale',
          grossAmount: '300.00',
          commissionAmount: '45.00',
          deductionAmount: '10.00',
          netAmount: '250.00',
          currency: 'TRY',
          settledAt: t,
        },
        // unmatched settlement (no orderId)
        {
          id: 'stl-u1',
          orderId: null,
          channel: 'trendyol',
          externalSettlementId: 'SU1',
          externalOrderNo: 'UNKNOWN-99',
          transactionType: 'deduction',
          grossAmount: '0.00',
          commissionAmount: '0.00',
          deductionAmount: '25.00',
          netAmount: '-25.00',
          currency: 'TRY',
          settledAt: t,
        },
      ],
    );

    const byId = new Map(report.rows.map((r) => [r.orderId, r]));
    expect(byId.get('ord-1')).toMatchObject({
      expectedNet: '410.00',
      paidNet: '410.00',
      discrepancy: '0.00',
      status: 'matched',
      settlementCount: 2,
    });
    expect(byId.get('ord-2')).toMatchObject({
      orderGross: '210.00',
      expectedNet: '178.50',
      paidNet: '178.49',
      discrepancy: '-0.01',
      status: 'underpaid',
    });
    expect(byId.get('ord-3')).toMatchObject({
      expectedNet: '245.00',
      paidNet: '250.00',
      discrepancy: '5.00',
      status: 'overpaid',
    });
    expect(byId.get('ord-4')).toMatchObject({
      expectedNet: '150.00',
      paidNet: '0.00',
      discrepancy: '0.00',
      status: 'unsettled',
    });

    expect(report.unmatchedSettlements).toHaveLength(1);
    expect(report.summary).toEqual({
      orderCount: 4,
      matchedCount: 1,
      underpaidCount: 1,
      overpaidCount: 1,
      unsettledCount: 1,
      unmatchedSettlementCount: 1,
      totalOrderGross: '1160.00',
      totalAwaitingGross: '150.00',
      totalCommission: '151.50',
      totalDeduction: '25.00',
      totalExpectedNet: '833.50',
      totalPaidNet: '838.49',
      totalDiscrepancy: '4.99',
      totalUnmatchedNet: '-25.00',
    });
  });

  it('returns zero totals when there are no orders or settlements', () => {
    const report = reconcileSettlements([], []);
    expect(report.rows).toEqual([]);
    expect(report.unmatchedSettlements).toEqual([]);
    expect(report.summary).toEqual({
      orderCount: 0,
      matchedCount: 0,
      underpaidCount: 0,
      overpaidCount: 0,
      unsettledCount: 0,
      unmatchedSettlementCount: 0,
      totalOrderGross: '0.00',
      totalAwaitingGross: '0.00',
      totalCommission: '0.00',
      totalDeduction: '0.00',
      totalExpectedNet: '0.00',
      totalPaidNet: '0.00',
      totalDiscrepancy: '0.00',
      totalUnmatchedNet: '0.00',
    });
  });

  it('keeps totalDiscrepancy and totalExpectedNet at 0.00 when all orders are unsettled', () => {
    const report = reconcileSettlements(
      [
        {
          id: 'ord-u1',
          channel: 'trendyol',
          externalOrderNo: 'TY-U1',
          status: 'shipped',
          total: '200.00',
          channelDiscountTotal: '25.00',
          currency: 'TRY',
          orderedAt: t,
        },
        {
          id: 'ord-u2',
          channel: 'trendyol',
          externalOrderNo: 'TY-U2',
          status: 'delivered',
          total: '100.00',
          channelDiscountTotal: '0.00',
          currency: 'TRY',
          orderedAt: t,
        },
      ],
      [],
    );

    expect(report.rows.every((r) => r.status === 'unsettled')).toBe(true);
    expect(report.rows.every((r) => r.discrepancy === '0.00')).toBe(true);
    expect(report.summary).toEqual({
      orderCount: 2,
      matchedCount: 0,
      underpaidCount: 0,
      overpaidCount: 0,
      unsettledCount: 2,
      unmatchedSettlementCount: 0,
      totalOrderGross: '325.00',
      totalAwaitingGross: '325.00',
      totalCommission: '0.00',
      totalDeduction: '0.00',
      totalExpectedNet: '0.00',
      totalPaidNet: '0.00',
      totalDiscrepancy: '0.00',
      totalUnmatchedNet: '0.00',
    });
  });
});
