import { describe, expect, it } from 'vitest';
import {
  computeMetrics,
  estimatedSales,
  type Snapshot,
} from './competitor-metrics.js';

const NOW = new Date('2026-12-20T12:00:00Z');
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000);
const snap = (
  daysAgo: number,
  price: number | null,
  stockQty: number | null,
): Snapshot => ({ capturedAt: at(daysAgo), price, stockQty });

describe('estimatedSales', () => {
  it('counts stock drops inside the window and ignores restocks', () => {
    const s = [
      snap(10, 100, 50),
      snap(5, 100, 40),
      snap(3, 100, 90),
      snap(1, 100, 80),
    ];
    expect(estimatedSales(s, NOW, 7)).toBe(10 + 10);
    // The 50 -> 40 drop is the first one observed; the first reading itself has no predecessor.
    expect(estimatedSales(s, NOW, 30)).toBe(20);
    expect(estimatedSales(s, NOW, 1)).toBe(0);
  });

  it('is zero with fewer than two stock readings', () => {
    expect(estimatedSales([snap(1, 10, 5)], NOW, 7)).toBe(0);
    expect(estimatedSales([], NOW, 7)).toBe(0);
  });

  it('skips readings without stock and sorts unsorted input', () => {
    const s = [snap(1, 10, 30), snap(4, 10, null), snap(6, 10, 40)];
    expect(estimatedSales(s, NOW, 7)).toBe(10);
  });
});

describe('computeMetrics', () => {
  it('gives price change and stock move against the reading a week ago', () => {
    const m = computeMetrics(
      [snap(9, 100, 80), snap(5, 95, 70), snap(0, 90, 60)],
      NOW,
    );
    expect(m.latestPrice).toBe(90);
    expect(m.latestStock).toBe(60);
    expect(m.priceChangePct).toBe(-10);
    expect(m.stockMove).toBe(-20);
    expect(m.salesWeekly).toBe(20);
    expect(m.snapshotCount).toBe(3);
  });

  it('uses the first reading as baseline when nothing is a week old', () => {
    const m = computeMetrics([snap(3, 50, 10), snap(1, 55, 6)], NOW);
    expect(m.priceChangePct).toBe(10);
    expect(m.stockMove).toBe(-4);
  });

  it('has no change figures from a single reading', () => {
    const m = computeMetrics([snap(1, 50, 10)], NOW);
    expect(m.priceChangePct).toBeNull();
    expect(m.stockMove).toBeNull();
    expect(m.latestPrice).toBe(50);
  });

  it('copes with price-only readings and a zero baseline price', () => {
    const m = computeMetrics([snap(8, 0, null), snap(1, 20, null)], NOW);
    expect(m.priceChangePct).toBeNull();
    expect(m.latestStock).toBeNull();
    expect(computeMetrics([], NOW).lastCapturedAt).toBeNull();
  });

  it('ignores readings dated in the future', () => {
    const m = computeMetrics([snap(2, 10, 9), snap(-3, 99, 1)], NOW);
    expect(m.latestPrice).toBe(10);
    expect(m.snapshotCount).toBe(1);
  });
});
