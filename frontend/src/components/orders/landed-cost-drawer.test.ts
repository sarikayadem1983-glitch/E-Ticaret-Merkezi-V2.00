import { describe, expect, it } from 'vitest';
import { costLines, type OrderCost } from './landed-cost-drawer';

const cost: OrderCost = {
  currency: 'TRY',
  excluded: false,
  units: 1,
  grossRevenue: '100.00',
  returnedRevenue: '0.00',
  orderDiscount: '10.00',
  netRevenue: '90.00',
  productCost: '40.00',
  commissionCost: '12.00',
  shippingCost: '15.00',
  returnCost: '0.00',
  otherCost: '3.00',
  netProfit: '20.00',
  marginPct: '22.22',
  missingCostItems: 0,
  commissionEstimated: true,
};

describe('costLines', () => {
  it('prints costs negative and leaves zero and revenue unsigned', () => {
    const m = new Map(costLines(cost).map((l) => [l.label, l.value]));
    expect(m.get('Brüt satış')).toBe('100.00');
    expect(m.get('İade edilen tutar')).toBe('0.00');
    expect(m.get('Sipariş indirimi')).toBe('-10.00');
    expect(m.get('Ürün maliyeti (COGS)')).toBe('-40.00');
    expect(m.get('Kargo')).toBe('-15.00');
  });
});
