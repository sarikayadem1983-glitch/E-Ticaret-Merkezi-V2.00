import { describe, expect, it } from 'vitest';
import {
  buildProfitReport,
  calculateOrderProfit,
  type OrderProfitContext,
  type OrderProfitInput,
} from './order-profit.js';
import type { CostProfile } from './profit-calc.js';

const PROFILE: CostProfile = {
  commissionPct: '15.00',
  paymentCommissionPct: '2.00',
  transactionFee: '5.00',
  shippingBrackets: [
    { maxDesi: '2.00', amount: '50.00' },
    { maxDesi: '10.00', amount: '80.00' },
  ],
  lowAmountThreshold: '200.00',
  lowAmountSurcharge: '10.00',
  returnRatePct: '5.00',
  returnShippingFee: '40.00',
  penaltyRatePct: '1.00',
  penaltyFee: '25.00',
  packagingFee: '3.00',
  storageFee: '1.00',
  adShare: '4.00',
};

function baseCtx(partial?: Partial<OrderProfitContext>): OrderProfitContext {
  return {
    profile: PROFILE,
    profileSource: 'profile',
    variantCosts: new Map([
      [
        'v1',
        {
          categoryId: 'cat1',
          desi: '1.50',
          purchaseCost: '100.00',
          costCurrency: 'TRY',
        },
      ],
    ]),
    categoryCommissions: new Map(),
    listingOverrides: new Map(),
    ...partial,
  };
}

describe('PRF-02 order profit calculation (hand-verified)', () => {
  it('calculates exact order profit without expectedReturn/expectedPenalty', () => {
    // 2 units @ 250.00 = 500.00 gross (above lowAmountThreshold 200 -> 0 surcharge)
    // Commission 15% of 500 = 75.00
    // Payment 2% of 500 = 10.00
    // Transaction 5 * 2 = 10.00
    // Shipping (desi 1.50 <= 2 -> 50) * 2 = 100.00
    // Packaging 3 * 2 = 6.00; Storage 1 * 2 = 2.00; Ad 4 * 2 = 8.00
    // Product cost 100 * 2 = 200.00
    // Total cost = 75 + 10 + 10 + 100 + 6 + 2 + 8 + 200 = 411.00
    // Net profit = 500.00 - 411.00 = 89.00; Margin = 89 / 500 * 100 = 17.80%
    const order: OrderProfitInput = {
      id: 'o1',
      companyId: 'c1',
      channel: 'trendyol',
      status: 'delivered',
      currency: 'TRY',
      discountTotal: '0.00',
      orderedAt: new Date('2026-12-10T10:00:00Z'),
      items: [
        {
          id: 'i1',
          variantId: 'v1',
          sku: 'SKU-1',
          name: 'Ürün 1',
          quantity: 2,
          unitPrice: '250.00',
          discount: '0.00',
          lineTotal: '500.00',
        },
      ],
      approvedReturns: [],
    };

    const res = calculateOrderProfit(order, baseCtx());
    expect(res.excluded).toBe(false);
    expect(res.netRevenue).toBe('500.00');
    expect(res.commissionCost).toBe('75.00');
    expect(res.shippingCost).toBe('100.00');
    expect(res.productCost).toBe('200.00');
    expect(res.returnCost).toBe('0.00');
    expect(res.otherCost).toBe('36.00'); // 10 + 10 + 6 + 2 + 8
    expect(res.totalCost).toBe('411.00');
    expect(res.netProfit).toBe('89.00');
    expect(res.marginPct).toBe('17.80');
    expect(res.missingCostItems).toBe(0);
  });

  it('applies partial approved return (reduces net units and adds actual return shipping)', () => {
    // 2 units @ 250.00 = 500.00 gross; 1 returned -> 1 net unit (250.00 net rev)
    // Net unit costs: comm 37.50, pay 5.00, txn 5.00, ship 50.00, pack 3.00, stor 1.00, ad 4.00, cost 100.00
    // Return shipping: 40.00 * 1 = 40.00
    // Total cost = 37.50 + 5 + 5 + 50 + 3 + 1 + 4 + 100 + 40 = 245.50
    // Net profit = 250.00 - 245.50 = 4.50; Margin = 4.50 / 250 * 100 = 1.80%
    const order: OrderProfitInput = {
      id: 'o2',
      companyId: 'c1',
      channel: 'trendyol',
      status: 'delivered',
      currency: 'TRY',
      discountTotal: '0.00',
      orderedAt: new Date('2026-12-10T10:00:00Z'),
      items: [
        {
          id: 'i1',
          variantId: 'v1',
          sku: 'SKU-1',
          name: 'Ürün 1',
          quantity: 2,
          unitPrice: '250.00',
          discount: '0.00',
          lineTotal: '500.00',
        },
      ],
      approvedReturns: [{ orderItemId: 'i1', quantity: 1 }],
    };

    const res = calculateOrderProfit(order, baseCtx());
    expect(res.units).toBe(1);
    expect(res.returnedUnits).toBe(1);
    expect(res.returnedRevenue).toBe('250.00');
    expect(res.netRevenue).toBe('250.00');
    expect(res.returnCost).toBe('40.00');
    expect(res.totalCost).toBe('245.50');
    expect(res.netProfit).toBe('4.50');
    expect(res.marginPct).toBe('1.80');
  });

  it('handles full returned order as negative profit equal to return shipping', () => {
    const order: OrderProfitInput = {
      id: 'o3',
      companyId: 'c1',
      channel: 'trendyol',
      status: 'returned',
      currency: 'TRY',
      discountTotal: '15.00',
      orderedAt: new Date('2026-12-10T10:00:00Z'),
      items: [
        {
          id: 'i1',
          variantId: 'v1',
          sku: 'SKU-1',
          name: 'Ürün 1',
          quantity: 2,
          unitPrice: '250.00',
          discount: '0.00',
          lineTotal: '500.00',
        },
      ],
      approvedReturns: [],
    };

    const res = calculateOrderProfit(order, baseCtx());
    expect(res.units).toBe(0);
    expect(res.returnedUnits).toBe(2);
    expect(res.netRevenue).toBe('0.00');
    expect(res.returnCost).toBe('80.00'); // 40 * 2
    expect(res.netProfit).toBe('-80.00');
    expect(res.marginPct).toBe('0.00');
  });

  it('excludes cancelled and unsupplied orders', () => {
    for (const status of ['cancelled', 'unsupplied']) {
      const res = calculateOrderProfit(
        {
          id: 'o-x',
          companyId: 'c1',
          channel: 'trendyol',
          status,
          currency: 'TRY',
          discountTotal: '0.00',
          orderedAt: new Date('2026-12-10T10:00:00Z'),
          items: [
            {
              id: 'i1',
              variantId: 'v1',
              sku: 'SKU-1',
              name: 'Ürün 1',
              quantity: 1,
              unitPrice: '250.00',
              discount: '0.00',
              lineTotal: '250.00',
            },
          ],
          approvedReturns: [],
        },
        baseCtx(),
      );
      expect(res.excluded).toBe(true);
      expect(res.netRevenue).toBe('0.00');
      expect(res.netProfit).toBe('0.00');
    }
  });

  it('respects override > category > profile priority and flags missing purchaseCost', () => {
    const order: OrderProfitInput = {
      id: 'o4',
      companyId: 'c1',
      channel: 'trendyol',
      status: 'delivered',
      currency: 'TRY',
      discountTotal: '0.00',
      orderedAt: new Date('2026-12-10T10:00:00Z'),
      items: [
        {
          id: 'i1',
          variantId: 'v1',
          sku: 'SKU-1',
          name: 'Ürün 1',
          quantity: 1,
          unitPrice: '100.00',
          discount: '0.00',
          lineTotal: '100.00',
        },
      ],
      approvedReturns: [],
    };

    const res = calculateOrderProfit(
      order,
      baseCtx({
        variantCosts: new Map([
          [
            'v1',
            {
              categoryId: 'cat1',
              desi: '5.00',
              purchaseCost: null,
              costCurrency: null,
            },
          ],
        ]),
        categoryCommissions: new Map([['cat1', '12.00']]),
        listingOverrides: new Map([['v1', { commissionPct: '0.00' }]]),
      }),
    );

    expect(res.commissionCost).toBe('0.00'); // override 0 beats category 12 and profile 15
    expect(res.shippingCost).toBe('80.00'); // desi 5 -> bracket 10 -> 80
    expect(res.missingCostItems).toBe(1);
    expect(res.productCost).toBe('0.00');
  });

  it('groups report by channel and product without mixing currencies', () => {
    const oTry = calculateOrderProfit(
      {
        id: 'o1',
        companyId: 'c1',
        channel: 'trendyol',
        status: 'delivered',
        currency: 'TRY',
        discountTotal: '0.00',
        orderedAt: new Date('2026-12-09T22:00:00Z'), // 2026-12-10 01:00 Istanbul
        items: [
          {
            id: 'i1',
            variantId: 'v1',
            sku: 'SKU-1',
            name: 'Ürün 1',
            quantity: 2,
            unitPrice: '250.00',
            discount: '0.00',
            lineTotal: '500.00',
          },
        ],
        approvedReturns: [],
      },
      baseCtx(),
    );

    const byDay = buildProfitReport([oTry], 'day');
    expect(byDay.rows).toHaveLength(1);
    expect(byDay.rows[0].key).toBe('2026-12-10');
    expect(byDay.rows[0].netProfit).toBe('89.00');
    expect(byDay.totals[0].currency).toBe('TRY');
    expect(byDay.totals[0].netProfit).toBe('89.00');

    const byProduct = buildProfitReport([oTry], 'product');
    expect(byProduct.rows[0].key).toBe('SKU-1');
    expect(byProduct.rows[0].netProfit).toBe('89.00');
    expect(byProduct.rows[0].unlinkedItems).toBe(0);
    expect(byProduct.totals[0].unlinkedItems).toBe(0);
  });

  it('distinguishes unlinkedItems from linked items missing purchase cost across order and report', () => {
    const order: OrderProfitInput = {
      id: 'o5',
      companyId: 'c1',
      channel: 'trendyol',
      status: 'delivered',
      currency: 'TRY',
      discountTotal: '0.00',
      orderedAt: new Date('2026-12-10T10:00:00Z'),
      items: [
        // Unlinked (variantId null) -> counts in both missingCostItems and unlinkedItems
        {
          id: 'i-unlinked',
          variantId: null,
          sku: 'UNLINKED-1',
          name: 'Bağsız Ürün',
          quantity: 1,
          unitPrice: '300.00',
          discount: '0.00',
          lineTotal: '300.00',
        },
        // Linked but missing purchase cost -> counts in missingCostItems only
        {
          id: 'i-nocost',
          variantId: 'v-nocost',
          sku: 'NOCOST-1',
          name: 'Maliyetsiz Ürün',
          quantity: 1,
          unitPrice: '300.00',
          discount: '0.00',
          lineTotal: '300.00',
        },
        // Linked with valid cost -> counts in neither
        {
          id: 'i-ok',
          variantId: 'v1',
          sku: 'SKU-1',
          name: 'Ürün 1',
          quantity: 1,
          unitPrice: '300.00',
          discount: '0.00',
          lineTotal: '300.00',
        },
        // Unlinked but fully returned (netQty === 0) -> counts in neither
        {
          id: 'i-ret',
          variantId: null,
          sku: 'UNLINKED-RET',
          name: 'İade Bağsız',
          quantity: 1,
          unitPrice: '300.00',
          discount: '0.00',
          lineTotal: '300.00',
        },
      ],
      approvedReturns: [{ orderItemId: 'i-ret', quantity: 1 }],
    };

    const res = calculateOrderProfit(
      order,
      baseCtx({
        variantCosts: new Map([
          [
            'v1',
            {
              categoryId: 'cat1',
              desi: '1.50',
              purchaseCost: '100.00',
              costCurrency: 'TRY',
            },
          ],
          [
            'v-nocost',
            {
              categoryId: 'cat1',
              desi: '1.50',
              purchaseCost: null,
              costCurrency: null,
            },
          ],
        ]),
      }),
    );

    expect(res.missingCostItems).toBe(2);
    expect(res.unlinkedItems).toBe(1);

    const byDay = buildProfitReport([res], 'day');
    expect(byDay.rows[0].missingCostItems).toBe(2);
    expect(byDay.rows[0].unlinkedItems).toBe(1);
    expect(byDay.totals[0].missingCostItems).toBe(2);
    expect(byDay.totals[0].unlinkedItems).toBe(1);

    const byChannel = buildProfitReport([res], 'channel');
    expect(byChannel.rows[0].missingCostItems).toBe(2);
    expect(byChannel.rows[0].unlinkedItems).toBe(1);

    const byProduct = buildProfitReport([res], 'product');
    const rowByKey = new Map(byProduct.rows.map((r) => [r.key, r]));
    expect(rowByKey.get('UNLINKED-1')).toMatchObject({
      missingCostItems: 1,
      unlinkedItems: 1,
    });
    expect(rowByKey.get('NOCOST-1')).toMatchObject({
      missingCostItems: 1,
      unlinkedItems: 0,
    });
    expect(rowByKey.get('SKU-1')).toMatchObject({
      missingCostItems: 0,
      unlinkedItems: 0,
    });
    expect(rowByKey.get('UNLINKED-RET')).toMatchObject({
      missingCostItems: 0,
      unlinkedItems: 0,
    });
    expect(byProduct.totals[0]).toMatchObject({
      missingCostItems: 2,
      unlinkedItems: 1,
    });
  });

  it('sets unlinkedItems to 0 for excluded orders', () => {
    const res = calculateOrderProfit(
      {
        id: 'o-cancel',
        companyId: 'c1',
        channel: 'trendyol',
        status: 'cancelled',
        currency: 'TRY',
        discountTotal: '0.00',
        orderedAt: new Date('2026-12-10T10:00:00Z'),
        items: [
          {
            id: 'i1',
            variantId: null,
            sku: 'X',
            name: 'X',
            quantity: 1,
            unitPrice: '100.00',
            discount: '0.00',
            lineTotal: '100.00',
          },
        ],
        approvedReturns: [],
      },
      baseCtx(),
    );
    expect(res.missingCostItems).toBe(0);
    expect(res.unlinkedItems).toBe(0);
  });
});
