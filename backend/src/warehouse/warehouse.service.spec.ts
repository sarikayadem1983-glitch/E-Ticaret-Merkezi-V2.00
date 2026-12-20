import { describe, expect, it, vi } from 'vitest';
import { WarehouseService } from './warehouse.service.js';

const user = { sub: 'u1' } as never;

function build() {
  const inventory = {
    totalsByVariant: vi.fn().mockResolvedValue([
      { variantId: 'v1', companyId: 'c1', onHand: 20, reserved: 3 },
      { variantId: 'v2', companyId: 'c1', onHand: 2, reserved: 5 },
      { variantId: 'v3', companyId: 'c1', onHand: 10, reserved: 0 },
    ]),
  };
  const products = {
    variantLabels: vi.fn().mockResolvedValue(
      new Map([
        ['v1', { sku: 'A', name: 'Ürün A', companyId: 'c1' }],
        ['v2', { sku: 'B', name: 'Ürün B', companyId: 'c1' }],
        ['v3', { sku: 'C', name: 'Ürün C', companyId: 'c1' }],
      ]),
    ),
    safetyStocks: vi.fn().mockResolvedValue(
      new Map([
        ['v1', 2],
        ['v2', 2],
      ]),
    ),
  };
  const orders = {
    soldUnitsByVariant: vi.fn().mockResolvedValue(
      new Map([
        ['v1', 70],
        ['v2', 14],
      ]),
    ),
  };
  return {
    svc: new WarehouseService(
      inventory as never,
      products as never,
      orders as never,
    ),
    inventory,
    products,
    orders,
  };
}

describe('WarehouseService.atpReport', () => {
  it('computes ATP, velocity and days until stock-out per variant', async () => {
    const { svc } = build();
    const r = await svc.atpReport(user, { page: 1, per_page: 50 });
    const by = Object.fromEntries(r.data.map((d) => [d.sku, d]));
    // v1: 20 - 3 - 2 = 15 ATP, 70 sold in 14 days = 5/day -> 3 days, critical.
    expect(by.A).toMatchObject({
      atp: 15,
      dailySalesVelocity: 5,
      daysUntilStockout: 3,
      severity: 'critical',
    });
    // v2: reserved exceeds stock, ATP never negative; velocity 1/day -> 0 days.
    expect(by.B).toMatchObject({
      atp: 0,
      daysUntilStockout: 0,
      severity: 'critical',
    });
    // v3: no safety row -> 0 safety, nothing sold -> no forecast.
    expect(by.C).toMatchObject({
      safety: 0,
      atp: 10,
      dailySalesVelocity: 0,
      daysUntilStockout: null,
      severity: 'none',
    });
    expect(r.meta).toEqual({ page: 1, per_page: 50, total: 3 });
  });

  it('pages in memory and only looks up the visible variants', async () => {
    const { svc, products, orders } = build();
    const r = await svc.atpReport(user, { page: 2, per_page: 2 });
    expect(r.data.map((d) => d.variantId)).toEqual(['v3']);
    expect(products.variantLabels).toHaveBeenCalledWith(['v3']);
    expect(orders.soldUnitsByVariant).toHaveBeenCalledWith(['v3'], 14);
  });
});
