import { describe, expect, it } from 'vitest';
import { RECON_LABEL, buildPnl, type ProfitChannelRow } from './finance';

const row = (o: Partial<ProfitChannelRow>): ProfitChannelRow => ({
  currency: 'TRY',
  netRevenue: '0',
  grossRevenue: '0',
  productCost: '0',
  commissionCost: '0',
  shippingCost: '0',
  returnCost: '0',
  otherCost: '0',
  netProfit: '0',
  missingCostItems: 0,
  ...o,
});

describe('buildPnl', () => {
  it('sums TRY channel rows and signs costs negative', () => {
    const { lines, net } = buildPnl([
      row({
        netRevenue: '1000.50',
        productCost: '400',
        commissionCost: '100',
        shippingCost: '50',
        netProfit: '450.50',
      }),
      row({
        netRevenue: '500',
        productCost: '200',
        commissionCost: '50',
        netProfit: '250',
      }),
    ]);
    expect(lines[0]).toEqual({ label: 'Net satış', value: 1500.5 });
    expect(lines[1]).toEqual({ label: 'Ürün maliyeti', value: -600 });
    expect(lines[2].value).toBe(-150);
    expect(lines[3].value).toBe(-50);
    expect(net).toBe(700.5);
  });
  it('skips other currencies and survives empty input', () => {
    expect(
      buildPnl([row({ currency: 'USD', netRevenue: '99' })]).lines[0].value,
    ).toBe(0);
    expect(buildPnl([]).net).toBe(0);
  });
  it('counts TRY order lines without a purchase cost, so the page can warn', () => {
    expect(
      buildPnl([
        row({ missingCostItems: 30, unlinkedItems: 4 }),
        row({ missingCostItems: 5, unlinkedItems: 1 }),
        row({ currency: 'USD', missingCostItems: 9, unlinkedItems: 3 }),
      ]),
    ).toMatchObject({ missingCostItems: 35, unlinkedItems: 5 });
    expect(buildPnl([])).toMatchObject({ missingCostItems: 0, unlinkedItems: 0 });
  });
});

describe('RECON_LABEL', () => {
  it('labels unsettled settlements neutrally as "Hakediş bekleniyor"', () => {
    expect(RECON_LABEL.unsettled).toBe('Hakediş bekleniyor');
  });
});
