import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { ProfitService } from './profit.service.js';

const USER: AuthUser = {
  sub: '11111111-1111-4111-8111-111111111111',
  tid: '22222222-2222-4222-8222-222222222222',
  perms: ['orders:read', 'products:write'],
  ver: 1,
};

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';

function setup() {
  const repository = {
    findEffectiveProfile: vi.fn(() => Promise.resolve(null)),
    findEffectiveCommission: vi.fn(() => Promise.resolve(null)),
    listOverrides: vi.fn(() => Promise.resolve([])),
    listProfileVersions: vi.fn(() => Promise.resolve([])),
    listCommissionVersions: vi.fn(() => Promise.resolve([])),
  };
  const access = {
    companyScope: vi.fn(() => Promise.resolve(null as string[] | null)),
    assertCompanyPermission: vi.fn(() => Promise.resolve()),
  };
  const companies = {};
  const products = {
    profitVariantsByIds: vi.fn(() =>
      Promise.resolve(
        new Map([
          [
            'v-nocost',
            {
              sku: 'SKU-NC',
              productName: 'Maliyetsiz',
              categoryId: null,
              desi: null,
              purchaseCost: null,
              costCurrency: null,
            },
          ],
        ]),
      ),
    ),
  };
  const orderSample = {
    id: ORDER_ID,
    companyId: COMPANY_ID,
    channel: 'trendyol',
    status: 'delivered',
    currency: 'TRY',
    subtotal: '500.00',
    discountTotal: '0.00',
    shippingTotal: '0.00',
    total: '500.00',
    orderedAt: new Date('2026-12-10T10:00:00Z'),
    items: [
      {
        id: 'i1',
        variantId: null,
        sku: 'UNLINKED',
        name: 'Bağsız',
        quantity: 1,
        unitPrice: '250.00',
        discount: '0.00',
        lineTotal: '250.00',
      },
      {
        id: 'i2',
        variantId: 'v-nocost',
        sku: 'SKU-NC',
        name: 'Maliyetsiz',
        quantity: 1,
        unitPrice: '250.00',
        discount: '0.00',
        lineTotal: '250.00',
      },
    ],
    returns: [],
  };
  const orders = {
    findOrderForProfit: vi.fn(() => Promise.resolve(orderSample)),
    findOrdersForProfitReport: vi.fn(() => Promise.resolve([orderSample])),
    setEconomics: vi.fn(() => Promise.resolve({ exceptionType: null })),
  };
  const audit = { record: vi.fn(() => Promise.resolve()) };

  const service = new ProfitService(
    repository as never,
    access as never,
    companies as never,
    products as never,
    orders as never,
    audit as never,
  );
  return { service };
}

describe('ProfitService unlinkedItems reporting', () => {
  it('exposes unlinkedItems in order profit, recalculateEconomics, and profit report', async () => {
    const { service } = setup();

    const byOrder = await service.calculateOrderProfitById(USER, ORDER_ID);
    expect(byOrder.data.missingCostItems).toBe(2);
    expect(byOrder.data.unlinkedItems).toBe(1);

    const econ = await service.recalculateEconomics(USER, ORDER_ID);
    expect(econ.data).toMatchObject({
      excluded: false,
      missingCostItems: 2,
      unlinkedItems: 1,
    });

    const report = await service.getProfitReport(USER, {
      from: '2026-12-10',
      to: '2026-12-10',
      group_by: 'day',
      company_id: COMPANY_ID,
    });
    expect(report.data[0]).toMatchObject({
      missingCostItems: 2,
      unlinkedItems: 1,
    });
    expect(report.meta.totals[0]).toMatchObject({
      missingCostItems: 2,
      unlinkedItems: 1,
    });
  });
});
