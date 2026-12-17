import type { StockReportRow } from '../reports/stock-report.js';

/** Days of cover at or below which a variant that still has stock counts as critical. */
export const CRITICAL_COVER_DAYS = 7;
const TOP_SELLERS = 5;
const LISTED_NAMES = 5;
const MAX_FACTS = 40;
const MAX_FACT_LENGTH = 200;
const MAX_NAME = 80;

export interface StockFactsInput {
  rows: StockReportRow[];
  totals: { variants: number; outOfStock: number; missingCost: number };
  days: number;
}

const label = (r: StockReportRow) =>
  `${r.name.slice(0, MAX_NAME)} (${r.sku.slice(0, 40)})`;

/**
 * Short Turkish facts from the aggregate stock report (AIE-02). The report is
 * already limited to what the member may read: companies outside the scope give
 * no rows, and costs are null without the cost permission, so the cost fact is
 * left out when no cost is visible. No customer data is involved.
 */
export function buildStockFacts(input: StockFactsInput): string[] {
  const { rows, totals, days } = input;
  const facts: string[] = [`Toplam varyant sayısı: ${totals.variants}.`];

  facts.push(`Stoksuz varyant sayısı: ${totals.outOfStock}.`);
  for (const r of rows.filter((x) => x.outOfStock).slice(0, LISTED_NAMES)) {
    facts.push(`Stoksuz ürün: ${label(r)}.`);
  }

  const critical = rows.filter(
    (r) =>
      !r.outOfStock &&
      r.daysOfCover !== null &&
      r.daysOfCover <= CRITICAL_COVER_DAYS,
  );
  facts.push(
    `Kritik stok (${CRITICAL_COVER_DAYS} gün içinde tükenecek) varyant sayısı: ${critical.length}.`,
  );
  for (const r of critical.slice(0, LISTED_NAMES)) {
    facts.push(`Kritik stok: ${label(r)}, ${r.daysOfCover} gün yeter.`);
  }

  const sellers = rows
    .filter((r) => r.soldUnits > 0)
    .sort((a, b) => b.soldUnits - a.soldUnits || a.sku.localeCompare(b.sku))
    .slice(0, TOP_SELLERS);
  sellers.forEach((r, i) => {
    facts.push(
      `Son ${days} günün en çok satanı #${i + 1}: ${label(r)}, ${r.soldUnits} adet.`,
    );
  });
  if (sellers.length === 0) {
    facts.push(`Son ${days} günde satış hareketi yok (en çok satan yok).`);
  }

  const costVisible =
    totals.missingCost > 0 || rows.some((r) => r.unitCost !== null);
  if (costVisible) {
    facts.push(`Maliyeti girilmemiş varyant sayısı: ${totals.missingCost}.`);
  }

  return facts.slice(0, MAX_FACTS).map((f) => f.slice(0, MAX_FACT_LENGTH));
}
