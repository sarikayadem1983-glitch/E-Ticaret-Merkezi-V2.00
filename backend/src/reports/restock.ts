/**
 * AIE-04: restock advice, pure so it is unit-tested without a database. The
 * forecast is the average daily net sales of the last 28 days (no seasonality);
 * the backtest says how far that same method was off on the last 14 days.
 */

export const HISTORY_DAYS = 56;
const WINDOW = 28;
const HOLDOUT = 14;

export interface RestockInput {
  variantId: string;
  companyId: string;
  sku: string;
  name: string;
  /** On hand minus reserved. */
  available: number;
  /** Still to be received on open purchase orders. */
  incoming: number;
  /** Net units sold per day, oldest first, HISTORY_DAYS long. */
  daily: number[];
}

export interface RestockRow {
  variantId: string;
  companyId: string;
  sku: string;
  name: string;
  available: number;
  incoming: number;
  dailyRate: string;
  /** Days until the shelf is empty at that rate. */
  daysLeft: number;
  suggestedQty: number;
}

/** A return can make a day negative; it never means negative demand. */
const rate = (days: number[]) =>
  Math.max(0, days.reduce((n, d) => n + d, 0) / days.length);

export function buildRestock(
  inputs: RestockInput[],
  { leadDays, coverDays }: { leadDays: number; coverDays: number },
) {
  const rows: RestockRow[] = [];
  let error = 0;
  let actual = 0;
  let points = 0;
  for (const i of inputs) {
    const test = i.daily.slice(-HOLDOUT);
    const predicted = rate(i.daily.slice(-HOLDOUT - WINDOW, -HOLDOUT));
    // Variants that never sold would only dilute the error.
    if (predicted > 0 || test.some((d) => d !== 0)) {
      for (const d of test) {
        error += Math.abs(d - predicted);
        actual += Math.max(0, d);
        points += 1;
      }
    }

    const perDay = rate(i.daily.slice(-WINDOW));
    const suggestedQty = Math.ceil(
      perDay * (leadDays + coverDays) - i.available - i.incoming,
    );
    if (perDay === 0 || suggestedQty <= 0) continue;
    rows.push({
      variantId: i.variantId,
      companyId: i.companyId,
      sku: i.sku,
      name: i.name,
      available: i.available,
      incoming: i.incoming,
      dailyRate: perDay.toFixed(2),
      daysLeft: Math.floor(i.available / perDay),
      suggestedQty,
    });
  }
  rows.sort((a, b) => a.daysLeft - b.daysLeft || a.sku.localeCompare(b.sku));
  return {
    rows,
    backtest: {
      holdoutDays: HOLDOUT,
      mae: actual > 0 ? (error / points).toFixed(2) : null,
      wape: actual > 0 ? (error / actual).toFixed(2) : null,
    },
  };
}
