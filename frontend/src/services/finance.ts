/** Kâr-Zarar & Mutabakat: gerçek uçlar `profit/report` ve `companies/:id/settlements/reconciliation`. */

export interface ProfitChannelRow {
  currency: string;
  netRevenue: string;
  grossRevenue: string;
  productCost: string;
  commissionCost: string;
  shippingCost: string;
  returnCost: string;
  otherCost: string;
  netProfit: string;
  missingCostItems: number;
  unlinkedItems?: number;
}

export interface PnlLine {
  label: string;
  value: number;
}

export const toNumber = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Sums TRY rows into P&L lines; costs are negative. Other currencies are skipped. */
export function buildPnl(rows: ProfitChannelRow[]): {
  lines: PnlLine[];
  net: number;
  missingCostItems: number;
  unlinkedItems: number;
} {
  const tl = rows.filter((r) => r.currency === 'TRY');
  const sum = (pick: (r: ProfitChannelRow) => string) =>
    Math.round(tl.reduce((s, r) => s + toNumber(pick(r)), 0) * 100) / 100;
  const lines: PnlLine[] = [
    { label: 'Net satış', value: sum((r) => r.netRevenue) },
    { label: 'Ürün maliyeti (COGS)', value: -sum((r) => r.productCost) },
    { label: 'Pazaryeri komisyonu', value: -sum((r) => r.commissionCost) },
    { label: 'Kargo', value: -sum((r) => r.shippingCost) },
    { label: 'İade maliyeti', value: -sum((r) => r.returnCost) },
    { label: 'Diğer giderler', value: -sum((r) => r.otherCost) },
  ];
  const missingCostItems = tl.reduce(
    (s, r) => s + (r.missingCostItems ?? 0),
    0,
  );
  const unlinkedItems = tl.reduce((s, r) => s + (r.unlinkedItems ?? 0), 0);
  return {
    lines,
    net: sum((r) => r.netProfit),
    missingCostItems,
    unlinkedItems,
  };
}

export interface ReconSummary {
  orderCount: number;
  matchedCount: number;
  underpaidCount: number;
  overpaidCount: number;
  unsettledCount: number;
  unmatchedSettlementCount?: number;
  totalExpectedNet: string;
  totalPaidNet: string;
  totalDiscrepancy: string;
  totalAwaitingGross?: string;
}

export interface ReconRow {
  orderId: string;
  channel: string;
  externalOrderNo: string | null;
  expectedNet: string;
  paidNet: string;
  discrepancy: string;
  status: 'matched' | 'underpaid' | 'overpaid' | 'unsettled';
}

export const RECON_LABEL: Record<ReconRow['status'], string> = {
  matched: 'Eşleşti',
  underpaid: 'Eksik ödeme',
  overpaid: 'Fazla ödeme',
  unsettled: 'Hakediş bekleniyor',
};
