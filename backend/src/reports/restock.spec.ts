import { describe, expect, it } from 'vitest';
import { buildRestock, type RestockInput } from './restock.js';

/** 56 days, oldest first. */
const series = (perDay: number, days = 56) => Array<number>(days).fill(perDay);
const input = (over: Partial<RestockInput>): RestockInput => ({
  variantId: 'v1',
  companyId: 'c1',
  sku: 'S-1',
  name: 'Ürün',
  available: 0,
  incoming: 0,
  daily: series(2),
  ...over,
});
const options = { leadDays: 7, coverDays: 30 };

describe('restock advice (AIE-04)', () => {
  it('suggests what lead time plus cover needs beyond stock and open orders', () => {
    const { rows } = buildRestock(
      [input({ available: 10, incoming: 20 })],
      options,
    );
    // 2/day × 37 days = 74, minus 10 on the shelf and 20 on the way.
    expect(rows[0]).toMatchObject({
      dailyRate: '2.00',
      suggestedQty: 44,
      daysLeft: 5,
    });
  });

  it('leaves out variants that have enough or do not sell', () => {
    const { rows } = buildRestock(
      [input({ available: 100 }), input({ variantId: 'v2', daily: series(0) })],
      options,
    );
    expect(rows).toEqual([]);
  });

  it('uses only the last 28 days for the rate and lists the most urgent first', () => {
    const { rows } = buildRestock(
      [
        input({
          variantId: 'slow',
          available: 20,
          daily: [...series(9, 28), ...series(1, 28)],
        }),
        input({ variantId: 'fast', available: 2, daily: series(4) }),
      ],
      options,
    );
    expect(rows.map((r) => [r.variantId, r.dailyRate])).toEqual([
      ['fast', '4.00'],
      ['slow', '1.00'],
    ]);
  });

  it('reports how wrong the same method was on the last 14 days', () => {
    // Trained on 2/day, the held-out days sold 4/day: off by 2 units a day, half of actual.
    const { backtest } = buildRestock(
      [input({ daily: [...series(2, 42), ...series(4, 14)] })],
      options,
    );
    expect(backtest).toEqual({ holdoutDays: 14, mae: '2.00', wape: '0.50' });
  });

  it('has no backtest figure without sales to compare with', () => {
    const { backtest } = buildRestock([input({ daily: series(0) })], options);
    expect(backtest).toEqual({ holdoutDays: 14, mae: null, wape: null });
  });
});
