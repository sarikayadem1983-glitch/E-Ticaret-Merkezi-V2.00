import { Prisma } from '../generated/prisma/client.js';

export const RECONCILIATION_STATUSES = [
  'matched',
  'underpaid',
  'overpaid',
  'unsettled',
] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

export interface ReconciliationOrderInput {
  id: string;
  channel: string;
  externalOrderNo: string | null;
  status: string;
  total: Prisma.Decimal | string | number;
  channelDiscountTotal: Prisma.Decimal | string | number;
  currency: string;
  orderedAt: Date;
}

export interface ReconciliationSettlementInput {
  id: string;
  orderId: string | null;
  channel: string;
  externalSettlementId: string;
  externalOrderNo: string | null;
  transactionType: string;
  grossAmount: Prisma.Decimal | string | number;
  commissionAmount: Prisma.Decimal | string | number;
  deductionAmount: Prisma.Decimal | string | number;
  netAmount: Prisma.Decimal | string | number;
  currency: string;
  settledAt: Date;
}

export interface OrderReconciliationRow {
  orderId: string;
  channel: string;
  externalOrderNo: string | null;
  orderStatus: string;
  orderedAt: string;
  currency: string;
  orderGross: string;
  commissionTotal: string;
  deductionTotal: string;
  expectedNet: string;
  paidNet: string;
  discrepancy: string;
  status: ReconciliationStatus;
  settlementCount: number;
}

export interface UnmatchedSettlementRow {
  id: string;
  channel: string;
  externalSettlementId: string;
  externalOrderNo: string | null;
  transactionType: string;
  netAmount: string;
  currency: string;
  settledAt: string;
}

export interface ReconciliationSummary {
  orderCount: number;
  matchedCount: number;
  underpaidCount: number;
  overpaidCount: number;
  unsettledCount: number;
  unmatchedSettlementCount: number;
  totalOrderGross: string;
  totalAwaitingGross: string;
  totalCommission: string;
  totalDeduction: string;
  totalExpectedNet: string;
  totalPaidNet: string;
  totalDiscrepancy: string;
  totalUnmatchedNet: string;
}

export interface ReconciliationReport {
  rows: OrderReconciliationRow[];
  unmatchedSettlements: UnmatchedSettlementRow[];
  summary: ReconciliationSummary;
}

const ZERO = new Prisma.Decimal(0);

function dec(v: Prisma.Decimal | string | number): Prisma.Decimal {
  return new Prisma.Decimal(v);
}

function round2(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Pure kurus-accurate reconciliation engine (STL-02).
 * Compares expected seller payout (orderGross - reportedCommission - reportedDeduction)
 * against actual paid net from settlement items.
 */
export function reconcileSettlements(
  orders: ReconciliationOrderInput[],
  settlements: ReconciliationSettlementInput[],
): ReconciliationReport {
  const byOrderId = new Map<string, ReconciliationSettlementInput[]>();
  const unmatchedSettlements: UnmatchedSettlementRow[] = [];
  let totalUnmatchedNet = ZERO;

  for (const item of settlements) {
    if (!item.orderId) {
      const net = round2(dec(item.netAmount));
      totalUnmatchedNet = totalUnmatchedNet.plus(net);
      unmatchedSettlements.push({
        id: item.id,
        channel: item.channel,
        externalSettlementId: item.externalSettlementId,
        externalOrderNo: item.externalOrderNo,
        transactionType: item.transactionType,
        netAmount: net.toFixed(2),
        currency: item.currency,
        settledAt: item.settledAt.toISOString(),
      });
      continue;
    }
    const list = byOrderId.get(item.orderId) ?? [];
    list.push(item);
    byOrderId.set(item.orderId, list);
  }

  let matchedCount = 0;
  let underpaidCount = 0;
  let overpaidCount = 0;
  let unsettledCount = 0;

  let totalOrderGross = ZERO;
  let totalAwaitingGross = ZERO;
  let totalCommission = ZERO;
  let totalDeduction = ZERO;
  let totalExpectedNet = ZERO;
  let totalPaidNet = ZERO;
  let totalDiscrepancy = ZERO;

  const rows: OrderReconciliationRow[] = orders.map((order) => {
    const items = byOrderId.get(order.id) ?? [];
    const orderGross = round2(dec(order.total).plus(dec(order.channelDiscountTotal)));

    let commission = ZERO;
    let deduction = ZERO;
    let paidNet = ZERO;
    for (const item of items) {
      commission = commission.plus(dec(item.commissionAmount));
      deduction = deduction.plus(dec(item.deductionAmount));
      paidNet = paidNet.plus(dec(item.netAmount));
    }
    commission = round2(commission);
    deduction = round2(deduction);
    paidNet = round2(paidNet);

    const expectedNet = round2(orderGross.minus(commission).minus(deduction));
    const settled = items.length > 0;
    const discrepancy = settled ? round2(paidNet.minus(expectedNet)) : ZERO;

    let status: ReconciliationStatus;
    if (!settled) {
      status = 'unsettled';
      unsettledCount++;
      totalAwaitingGross = totalAwaitingGross.plus(orderGross);
    } else if (discrepancy.eq(ZERO)) {
      status = 'matched';
      matchedCount++;
    } else if (discrepancy.lt(ZERO)) {
      status = 'underpaid';
      underpaidCount++;
    } else {
      status = 'overpaid';
      overpaidCount++;
    }

    totalOrderGross = totalOrderGross.plus(orderGross);
    if (settled) {
      totalCommission = totalCommission.plus(commission);
      totalDeduction = totalDeduction.plus(deduction);
      totalExpectedNet = totalExpectedNet.plus(expectedNet);
      totalPaidNet = totalPaidNet.plus(paidNet);
      totalDiscrepancy = totalDiscrepancy.plus(discrepancy);
    }

    return {
      orderId: order.id,
      channel: order.channel,
      externalOrderNo: order.externalOrderNo,
      orderStatus: order.status,
      orderedAt: order.orderedAt.toISOString(),
      currency: order.currency,
      orderGross: orderGross.toFixed(2),
      commissionTotal: commission.toFixed(2),
      deductionTotal: deduction.toFixed(2),
      expectedNet: expectedNet.toFixed(2),
      paidNet: paidNet.toFixed(2),
      discrepancy: discrepancy.toFixed(2),
      status,
      settlementCount: items.length,
    };
  });

  return {
    rows,
    unmatchedSettlements,
    summary: {
      orderCount: rows.length,
      matchedCount,
      underpaidCount,
      overpaidCount,
      unsettledCount,
      unmatchedSettlementCount: unmatchedSettlements.length,
      totalOrderGross: round2(totalOrderGross).toFixed(2),
      totalAwaitingGross: round2(totalAwaitingGross).toFixed(2),
      totalCommission: round2(totalCommission).toFixed(2),
      totalDeduction: round2(totalDeduction).toFixed(2),
      totalExpectedNet: round2(totalExpectedNet).toFixed(2),
      totalPaidNet: round2(totalPaidNet).toFixed(2),
      totalDiscrepancy: round2(totalDiscrepancy).toFixed(2),
      totalUnmatchedNet: round2(totalUnmatchedNet).toFixed(2),
    },
  };
}
