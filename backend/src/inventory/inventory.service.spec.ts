import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { InventoryService } from './inventory.service.js';

const USER: AuthUser = {
  sub: '11111111-1111-4111-8111-111111111111',
  tid: '22222222-2222-4222-8222-222222222222',
  perms: ['inventory:read'],
  ver: 1,
};

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';

function setup() {
  const prisma = {
    stockThreshold: {
      findMany: vi.fn<
        () => Promise<{ variantId: string; companyId: string; threshold: number }[]>
      >(() => Promise.resolve([])),
    },
    stockLevel: {
      groupBy: vi.fn<
        () => Promise<
          { variantId: string; _sum: { onHand: number | null; reserved: number | null } }[]
        >
      >(() => Promise.resolve([])),
    },
  };
  const access = {
    companyScope: vi.fn(() => Promise.resolve(null as string[] | null)),
    assertCompanyPermission: vi.fn(() => Promise.resolve()),
  };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const companies = {};
  const products = {
    sellableVariantIds: vi.fn(() => Promise.resolve([] as string[])),
    variantLabels: vi.fn(() =>
      Promise.resolve(
        new Map<string, { sku: string; name: string; companyId: string }>(),
      ),
    ),
  };

  const service = new InventoryService(
    prisma as never,
    access as never,
    audit as never,
    companies as never,
    products as never,
  );
  return { service, prisma, access, products };
}

describe('InventoryService.lowStock outOfStock meta', () => {
  it('returns meta.outOfStock even when no thresholds are configured (missing stock row counts as 0)', async () => {
    const { service, prisma, products } = setup();
    products.sellableVariantIds.mockResolvedValue([
      'v-no-row',
      'v-zero-avail',
      'v-positive',
    ]);
    prisma.stockLevel.groupBy.mockResolvedValue([
      { variantId: 'v-zero-avail', _sum: { onHand: 4, reserved: 4 } },
      { variantId: 'v-positive', _sum: { onHand: 5, reserved: 2 } },
    ]);

    const res = await service.lowStock(USER, { company_id: COMPANY_ID });

    expect(res).toEqual({
      data: [],
      meta: { outOfStock: 2 },
    });
    expect(products.sellableVariantIds).toHaveBeenCalledWith([COMPANY_ID]);
    expect(prisma.stockLevel.groupBy).toHaveBeenCalledTimes(1);
    expect(products.variantLabels).not.toHaveBeenCalled();
  });

  it('keeps threshold data unchanged while adding meta.outOfStock via bulk queries', async () => {
    const { service, prisma, products } = setup();
    prisma.stockThreshold.findMany.mockResolvedValue([
      { variantId: 'v1', companyId: COMPANY_ID, threshold: 5 },
      { variantId: 'v2', companyId: COMPANY_ID, threshold: 2 },
    ]);
    products.sellableVariantIds.mockResolvedValue(['v1', 'v2', 'v3-no-threshold']);
    prisma.stockLevel.groupBy.mockResolvedValue([
      { variantId: 'v1', _sum: { onHand: 3, reserved: 0 } },
      { variantId: 'v2', _sum: { onHand: 10, reserved: 10 } },
    ]);
    products.variantLabels.mockResolvedValue(
      new Map([
        ['v1', { sku: 'SKU-1', name: 'Ürün 1', companyId: COMPANY_ID }],
        ['v2', { sku: 'SKU-2', name: 'Ürün 2', companyId: COMPANY_ID }],
      ]),
    );

    const res = await service.lowStock(USER, {});

    expect(res.data).toEqual([
      {
        variantId: 'v2',
        companyId: COMPANY_ID,
        sku: 'SKU-2',
        productName: 'Ürün 2',
        threshold: 2,
        available: 0,
      },
      {
        variantId: 'v1',
        companyId: COMPANY_ID,
        sku: 'SKU-1',
        productName: 'Ürün 1',
        threshold: 5,
        available: 3,
      },
    ]);
    // v2 (0 available) and v3-no-threshold (missing stock row -> 0) are out of stock; v1 has 3.
    expect(res.meta).toEqual({ outOfStock: 2 });
    expect(prisma.stockLevel.groupBy).toHaveBeenCalledTimes(1);
  });

  it('returns empty data and outOfStock: 0 when user has no readable companies', async () => {
    const { service, prisma, access, products } = setup();
    access.companyScope.mockResolvedValue(['other-company']);

    const res = await service.lowStock(USER, { company_id: COMPANY_ID });

    expect(res).toEqual({ data: [], meta: { outOfStock: 0 } });
    expect(products.sellableVariantIds).not.toHaveBeenCalled();
    expect(prisma.stockLevel.groupBy).not.toHaveBeenCalled();
  });
});
