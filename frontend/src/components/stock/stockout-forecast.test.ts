import { describe, expect, it } from 'vitest';
import { atRisk, type AtpRow } from './stockout-forecast';

const row = (o: Partial<AtpRow>): AtpRow => ({
  variantId: 'v',
  sku: 'S',
  productName: 'P',
  physical: 10,
  reserved: 0,
  safety: 0,
  atp: 10,
  dailySalesVelocity: 1,
  daysUntilStockout: 10,
  severity: 'warning',
  ...o,
});

describe('atRisk', () => {
  it('keeps only critical/warning rows, soonest first', () => {
    const out = atRisk([
      row({ variantId: 'a', daysUntilStockout: 9 }),
      row({ variantId: 'b', daysUntilStockout: 2, severity: 'critical' }),
      row({ variantId: 'c', daysUntilStockout: 40, severity: 'ok' }),
      row({ variantId: 'd', daysUntilStockout: null, severity: 'none' }),
    ]);
    expect(out.map((r) => r.variantId)).toEqual(['b', 'a']);
  });
});
