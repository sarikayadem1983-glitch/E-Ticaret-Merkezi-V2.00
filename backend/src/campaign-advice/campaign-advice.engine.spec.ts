import { adviseCampaign, type CampaignAdviceInput } from './campaign-advice.engine.js';

const base = (over: Partial<CampaignAdviceInput> = {}): CampaignAdviceInput => ({
  campaignId: 'c1',
  name: 'Kampanya',
  channel: 'trendyol',
  from: '2026-12-01',
  to: '2026-12-10',
  items: [
    { sku: 'A', name: 'A', originalAmount: '100.00', campaignAmount: '80.00', currency: 'TRY' },
  ],
  profitRows: [
    { sku: 'A', currency: 'TRY', units: 10, netRevenue: '800.00', totalCost: '600.00', netProfit: '200.00', missingCostItems: 0 },
  ],
  spend: [{ currency: 'TRY', amount: '50.00' }],
  ...over,
});
const codes = (i: CampaignAdviceInput) => adviseCampaign(i).suggestions.map((s) => s.code);

describe('adviseCampaign', () => {
  it('says so and invents nothing when there is no data', () => {
    const r = adviseCampaign(base({ profitRows: [], spend: [] }));
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0]).toMatchObject({ code: 'NO_DATA', direction: 'no_data' });
  });

  it('reports missing ad spend instead of a budget suggestion', () => {
    const c = codes(base({ spend: [] }));
    expect(c).toContain('NO_AD_SPEND');
    expect(c).not.toContain('BUDGET_INCREASE');
    expect(c).not.toContain('BUDGET_DECREASE');
  });

  it('suggests raising the budget when ROAS is well above break-even', () => {
    const r = adviseCampaign(base());
    const s = r.suggestions.find((x) => x.code === 'BUDGET_INCREASE')!;
    // break-even ROAS 800/200 = 4.00; ROAS 800/50 = 16.00; +20% of 50 = 60.00
    expect(s.numbers).toMatchObject({
      roas: '16.00',
      breakEvenRoas: '4.00',
      profitAfterAds: '150.00',
      suggestedBudget: '60.00',
    });
  });

  it('suggests lowering and caps the budget at the profit before ads', () => {
    const s = adviseCampaign(base({ spend: [{ currency: 'TRY', amount: '260.00' }] }))
      .suggestions.find((x) => x.code === 'BUDGET_DECREASE')!;
    expect(s.numbers).toMatchObject({ profitAfterAds: '-60.00', maxBreakEvenBudget: '200.00' });
  });

  it('keeps the budget in the middle band', () => {
    // ROAS 800/190 = 4.21 < 4 * 1.5
    expect(codes(base({ spend: [{ currency: 'TRY', amount: '190.00' }] }))).toContain('BUDGET_KEEP');
  });

  it('flags spend with no sales', () => {
    expect(codes(base({ profitRows: [] }))).toContain('SPEND_WITHOUT_SALES');
  });

  it('never suggests growth while costs are missing', () => {
    const c = codes(
      base({
        profitRows: [
          { sku: 'A', currency: 'TRY', units: 10, netRevenue: '800.00', totalCost: '0.00', netProfit: '800.00', missingCostItems: 2 },
        ],
      }),
    );
    expect(c).toContain('MISSING_COST');
    expect(c).not.toContain('BUDGET_INCREASE');
  });

  it('caps a discount that is deeper than break-even', () => {
    // unit cost 60 on list 100: break-even 40%. Discount 50% -> cap.
    const s = adviseCampaign(
      base({
        items: [{ sku: 'A', name: 'A', originalAmount: '100.00', campaignAmount: '50.00', currency: 'TRY' }],
      }),
    ).suggestions.find((x) => x.code === 'DISCOUNT_CAP')!;
    expect(s.direction).toBe('cap_discount');
    expect(s.numbers).toMatchObject({ unitCost: '60.00', discountPct: '50.00', breakEvenDiscountPct: '40.00' });
  });

  it('does not cap a discount within break-even', () => {
    expect(codes(base())).not.toContain('DISCOUNT_CAP');
  });

  it('handles cost above list price (no discount can pay)', () => {
    const s = adviseCampaign(
      base({
        items: [{ sku: 'A', name: 'A', originalAmount: '50.00', campaignAmount: '40.00', currency: 'TRY' }],
      }),
    ).suggestions.find((x) => x.code === 'DISCOUNT_CAP')!;
    expect(s.numbers.breakEvenDiscountPct).toBe('0.00');
  });

  it('keeps currencies apart', () => {
    const r = adviseCampaign(base({ spend: [{ currency: 'EUR', amount: '10.00' }] }));
    const eur = r.suggestions.filter((s) => s.currency === 'EUR');
    expect(eur.map((s) => s.code)).toEqual(['SPEND_WITHOUT_SALES']);
  });

  it('has no float drift', () => {
    const r = adviseCampaign(
      base({
        profitRows: [
          { sku: 'A', currency: 'TRY', units: 3, netRevenue: '0.30', totalCost: '0.10', netProfit: '0.20', missingCostItems: 0 },
        ],
        spend: [{ currency: 'TRY', amount: '0.10' }, { currency: 'TRY', amount: '0.20' }],
      }),
    );
    expect(r.suggestions.find((s) => s.numbers.spend)!.numbers.spend).toBe('0.30');
  });
});
