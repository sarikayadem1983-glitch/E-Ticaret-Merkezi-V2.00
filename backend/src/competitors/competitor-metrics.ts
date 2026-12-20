/**
 * Competitor tracking metrics from manually entered snapshots. Pure.
 * Sales are an estimate: every drop of the competitor's stock between two readings counts as
 * units sold; a rise is a restock and counts as nothing.
 */

export interface Snapshot {
  capturedAt: Date;
  price: number | null;
  stockQty: number | null;
}

export interface CompetitorMetrics {
  latestPrice: number | null;
  latestStock: number | null;
  lastCapturedAt: Date | null;
  salesDaily: number;
  salesWeekly: number;
  salesMonthly: number;
  /** % change of the price against the reading a week ago (or the first reading). */
  priceChangePct: number | null;
  /** Stock units gained (+) or lost (-) against the same baseline. */
  stockMove: number | null;
  snapshotCount: number;
}

const DAY = 86_400_000;

const byTime = (a: Snapshot, b: Snapshot) =>
  a.capturedAt.getTime() - b.capturedAt.getTime();

/** Units that left the competitor's stock in the last `days` days. */
export function estimatedSales(
  snapshots: Snapshot[],
  now: Date,
  days: number,
): number {
  const series = snapshots.filter((s) => s.stockQty !== null).sort(byTime);
  const since = now.getTime() - days * DAY;
  let sold = 0;
  for (let i = 1; i < series.length; i++) {
    const cur = series[i];
    if (cur.capturedAt.getTime() <= since) continue;
    if (cur.capturedAt.getTime() > now.getTime()) continue;
    const drop = (series[i - 1].stockQty as number) - (cur.stockQty as number);
    if (drop > 0) sold += drop;
  }
  return sold;
}

/** Last reading at or before one week ago, else the first reading of the series. */
function baselineOf<T extends Snapshot>(series: T[], now: Date): T | null {
  if (series.length === 0) return null;
  const weekAgo = now.getTime() - 7 * DAY;
  const old = series.filter((s) => s.capturedAt.getTime() <= weekAgo);
  return old.length > 0 ? old[old.length - 1] : series[0];
}

export function computeMetrics(
  snapshots: Snapshot[],
  now: Date = new Date(),
): CompetitorMetrics {
  const all = [...snapshots]
    .filter((s) => s.capturedAt.getTime() <= now.getTime())
    .sort(byTime);
  const prices = all.filter((s) => s.price !== null);
  const stocks = all.filter((s) => s.stockQty !== null);

  const latestPrice = prices.at(-1)?.price ?? null;
  const latestStock = stocks.at(-1)?.stockQty ?? null;

  let priceChangePct: number | null = null;
  const pBase = baselineOf(prices, now);
  if (pBase && prices.length > 1 && pBase !== prices.at(-1)) {
    const base = pBase.price as number;
    if (base > 0 && latestPrice !== null) {
      priceChangePct = Math.round(((latestPrice - base) / base) * 1000) / 10;
    }
  }

  let stockMove: number | null = null;
  const sBase = baselineOf(stocks, now);
  if (sBase && stocks.length > 1 && sBase !== stocks.at(-1)) {
    stockMove = (latestStock as number) - (sBase.stockQty as number);
  }

  return {
    latestPrice,
    latestStock,
    lastCapturedAt: all.at(-1)?.capturedAt ?? null,
    salesDaily: estimatedSales(all, now, 1),
    salesWeekly: estimatedSales(all, now, 7),
    salesMonthly: estimatedSales(all, now, 30),
    priceChangePct,
    stockMove,
    snapshotCount: all.length,
  };
}
