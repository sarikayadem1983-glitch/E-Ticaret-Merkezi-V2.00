import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ProductsService } from './products.service.js';

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(0)),
    product: {
      count: vi.fn(() => Promise.resolve(0)),
      findMany: vi.fn(() => Promise.resolve([] as { id: string }[])),
      updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const prisma = {
    productVariant: {
      findMany: vi.fn(() => Promise.resolve([] as { id: string }[])),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const repository = {
    prisma,
    createProduct: vi.fn(
      (
        _tx: unknown,
        data: { companyId: string; name: string; vatRate: string | null; status?: string },
        variants: { sku: string; barcode: string }[],
      ) =>
        Promise.resolve({
          id: 'prod-1',
          companyId: data.companyId,
          categoryId: null,
          brandId: null,
          name: data.name,
          titleSuffix: null,
          description: null,
          status: data.status ?? 'draft',
          vatRate: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          variants: variants.map((v, idx) => ({
            id: `var-${idx + 1}`,
            productId: 'prod-1',
            sku: v.sku,
            barcode: v.barcode,
            desi: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            attributeValues: [],
            prices: [],
          })),
        }),
    ),
  };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const access = {};
  const companies = {
    activeByIds: vi.fn(() => Promise.resolve([COMPANY_ID])),
  };
  const attributes = {};
  const limits = {
    assertCanAdd: vi.fn(() => Promise.resolve()),
  };

  const service = new ProductsService(
    repository as never,
    audit as never,
    access as never,
    companies as never,
    attributes as never,
    limits as never,
  );
  return { service, repository, prisma, tx, audit, limits };
}

describe('ProductsService channel status & sellableVariantIds', () => {
  it('createFromChannel writes requested active status and still enforces plan limit', async () => {
    const { service, repository, limits, audit } = setup();

    const created = await service.createFromChannel(
      COMPANY_ID,
      {
        name: 'Aktif Ürün',
        vatRate: '20',
        status: 'active',
        variants: [{ sku: 'SKU-1', barcode: '8690001' }],
      },
      ACTOR_ID,
    );

    expect(created.id).toBe('prod-1');
    expect(limits.assertCanAdd).toHaveBeenCalledTimes(1);
    expect(repository.createProduct).toHaveBeenCalledWith(
      expect.anything(),
      {
        companyId: COMPANY_ID,
        name: 'Aktif Ürün',
        vatRate: '20',
        status: 'active',
      },
      [{ sku: 'SKU-1', barcode: '8690001' }],
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CREATE',
        entityType: 'Product',
        after: expect.objectContaining({ status: 'active' }),
      }),
      expect.anything(),
    );

    // Plan limit rejection blocks creation.
    limits.assertCanAdd.mockRejectedValueOnce(
      new ForbiddenException({ code: 'PLAN_LIMIT_REACHED' }),
    );
    await expect(
      service.createFromChannel(
        COMPANY_ID,
        {
          name: 'Blocked',
          vatRate: null,
          status: 'active',
          variants: [{ sku: 'SKU-2', barcode: '8690002' }],
        },
        ACTOR_ID,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('activateDraftsFromChannel only promotes draft -> active and leaves archived/active products untouched', async () => {
    const { service, tx, audit } = setup();
    tx.product.findMany.mockResolvedValue([{ id: 'p-draft' }]);

    const count = await service.activateDraftsFromChannel(
      COMPANY_ID,
      ['v-draft', 'v-archived'],
      ACTOR_ID,
    );

    expect(count).toBe(1);
    expect(tx.product.findMany).toHaveBeenCalledWith({
      where: {
        companyId: COMPANY_ID,
        deletedAt: null,
        status: 'draft',
        variants: { some: { id: { in: ['v-draft', 'v-archived'] }, deletedAt: null } },
      },
      select: { id: true },
    });
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'p-draft',
        companyId: COMPANY_ID,
        deletedAt: null,
        status: 'draft',
      },
      data: { status: 'active' },
    });
    expect(audit.record).toHaveBeenCalledWith(
      {
        action: 'UPDATE',
        module: 'catalog',
        entityType: 'Product',
        entityId: 'p-draft',
        before: { status: 'draft' },
        after: { status: 'active' },
        actorUserId: ACTOR_ID,
      },
      tx,
    );

    // When no drafts match (e.g. only archived or already-active products), nothing is updated.
    tx.product.findMany.mockResolvedValueOnce([]);
    tx.product.updateMany.mockClear();
    expect(
      await service.activateDraftsFromChannel(COMPANY_ID, ['v-archived'], null),
    ).toBe(0);
    expect(tx.product.updateMany).not.toHaveBeenCalled();
  });

  it('sellableVariantIds excludes deleted variants/products and archived products', async () => {
    const { service, prisma } = setup();
    prisma.productVariant.findMany.mockResolvedValue([
      { id: 'v1' },
      { id: 'v2' },
    ]);

    expect(await service.sellableVariantIds([COMPANY_ID])).toEqual(['v1', 'v2']);
    expect(prisma.productVariant.findMany).toHaveBeenCalledWith({
      where: {
        companyId: { in: [COMPANY_ID] },
        deletedAt: null,
        product: { deletedAt: null, status: { not: 'archived' } },
      },
      select: { id: true },
    });

    prisma.productVariant.findMany.mockClear();
    expect(await service.sellableVariantIds([])).toEqual([]);
    expect(prisma.productVariant.findMany).not.toHaveBeenCalled();
  });
});
