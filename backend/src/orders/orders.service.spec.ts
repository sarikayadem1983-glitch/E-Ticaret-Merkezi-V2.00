import 'reflect-metadata';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/decorators.js';
import { validationPipe } from '../common/validation.pipe.js';
import { Prisma } from '../generated/prisma/client.js';
import { shipByDeadline } from '../ops-engines/order-economics.js';
import { OrdersController } from './orders.controller.js';
import { AutoLinkOrderItemsDto, LinkOrderItemDto } from './orders.dto.js';
import { OrdersService } from './orders.service.js';

const USER: AuthUser = {
  sub: '11111111-1111-4111-8111-111111111111',
  tid: '22222222-2222-4222-8222-222222222222',
  perms: ['orders:read', 'orders:write'],
  ver: 1,
};

const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const ITEM_ID = '55555555-5555-4555-8555-555555555555';
const VARIANT_ID = '66666666-6666-4666-8666-666666666666';
const VARIANT_ID_2 = '77777777-7777-4777-8777-777777777777';

function makeService() {
  const tx = {
    order: {
      findFirst:
        vi.fn<
          (args: {
            where: { id: string; companyId?: string };
          }) => Promise<unknown>
        >(),
      updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
    },
    orderItem: {
      findFirst:
        vi.fn<
          (args: {
            where: { id: string; orderId?: string };
          }) => Promise<unknown>
        >(),
      updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const prisma = {
    order: {
      findFirst: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: vi.fn<(args?: unknown) => Promise<unknown[]>>(() =>
        Promise.resolve([]),
      ),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    orderItem: {
      findMany: vi.fn<(args?: unknown) => Promise<unknown[]>>(() =>
        Promise.resolve([]),
      ),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const access = {
    companyScope: vi.fn(() => Promise.resolve(null as string[] | null)),
    assertCompanyPermission: vi.fn(() => Promise.resolve()),
  };
  const audit = {
    record: vi.fn(() => Promise.resolve()),
  };
  const companies = {
    namesByIds: vi.fn(() => Promise.resolve(new Map([[COMPANY_ID, 'Firma']]))),
    activeByIds: vi.fn(() => Promise.resolve([COMPANY_ID])),
  };
  const products = {
    variantsForOrder: vi.fn<
      (
        companyId: string,
        ids: string[],
        tx?: unknown,
      ) => Promise<
        {
          id: string;
          sku: string;
          name: string;
          vatRate: Prisma.Decimal | null;
        }[]
      >
    >(() =>
      Promise.resolve([
        { id: VARIANT_ID, sku: 'SKU-1', name: 'Ürün', vatRate: null },
      ]),
    ),
    matchVariantsForChannel: vi.fn<
      (
        companyId: string,
        barcodes: string[],
        skus: string[],
      ) => Promise<{ id: string; sku: string; barcode: string | null }[]>
    >(() => Promise.resolve([])),
  };
  const reservations = {
    coveredLines: vi.fn(() => Promise.resolve(new Set<string>())),
    reserve: vi.fn(() => Promise.resolve()),
    consume: vi.fn(() => Promise.resolve(0)),
    release: vi.fn(() => Promise.resolve(0)),
  };
  const inventory = {
    usesStock: vi.fn(() => Promise.resolve(true)),
    defaultWarehouse: vi.fn(() => Promise.resolve('wh-1')),
  };
  const customers = {};

  const service = new OrdersService(
    prisma as never,
    access as never,
    audit as never,
    companies as never,
    products as never,
    reservations as never,
    inventory as never,
    customers as never,
  );

  return {
    service,
    prisma,
    tx,
    access,
    audit,
    companies,
    products,
    reservations,
    inventory,
  };
}

function detailRow(
  over: Partial<{ id: string; status: string; variantId: string | null }> = {},
) {
  const now = new Date('2026-12-20T12:00:00Z');
  return {
    id: over.id ?? ORDER_ID,
    companyId: COMPANY_ID,
    channel: 'trendyol',
    channelAccountId: null,
    externalOrderNo: 'TY-100',
    status: over.status ?? 'delivered',
    currency: 'TRY',
    subtotal: new Prisma.Decimal('100.00'),
    discountTotal: new Prisma.Decimal('0.00'),
    channelDiscountTotal: new Prisma.Decimal('0.00'),
    shippingTotal: new Prisma.Decimal('0.00'),
    total: new Prisma.Decimal('100.00'),
    orderedAt: now,
    cargoProvider: null,
    trackingNo: null,
    trackingUrl: null,
    customerId: null,
    netProfit: null,
    profitMargin: null,
    exceptionType: null,
    slaDeadline: null,
    invoiceHoldAt: null,
    invoiceHoldNote: null,
    suggestedCarrier: null,
    suggestedCarrierNote: null,
    createdAt: now,
    updatedAt: now,
    items: [
      {
        id: ITEM_ID,
        variantId: over.variantId ?? VARIANT_ID,
        externalLineId: 'L1',
        sku: 'SKU-1',
        barcode: '8690001',
        name: 'Ürün',
        quantity: 1,
        unitPrice: new Prisma.Decimal('100.00'),
        discount: new Prisma.Decimal('0.00'),
        vatRate: new Prisma.Decimal('20.00'),
        lineTotal: new Prisma.Decimal('100.00'),
      },
    ],
    statusHistory: [],
  };
}

describe('OrdersService effective SLA deadline (read-only)', () => {
  it('slaRadar computes effective deadline from orderedAt when slaDeadline is null and never writes to DB', async () => {
    const { service, prisma } = makeService();
    const elevenDaysAgo = new Date(Date.now() - 11 * 86_400_000);
    const futureDeadline = new Date(Date.now() + 2 * 3_600_000);
    prisma.order.findMany.mockResolvedValue([
      { slaDeadline: null, orderedAt: elevenDaysAgo, status: 'created' },
      {
        slaDeadline: futureDeadline,
        orderedAt: elevenDaysAgo,
        status: 'picking',
      },
      { slaDeadline: null, orderedAt: null, status: 'created' },
    ]);

    const res = await service.slaRadar(USER, COMPANY_ID);

    expect(res.data).toEqual({
      overdue: 1,
      under1h: 1,
      under4h: 2,
      under8h: 2,
      noDeadline: 1,
    });
    expect(prisma.order.update).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('listExceptions includes NULL-deadline overdue unshipped orders, sorts in memory, preserves take: 500', async () => {
    const { service, prisma } = makeService();
    const elevenDaysAgo = new Date(Date.now() - 11 * 86_400_000);
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    const explicitLater = new Date(Date.now() - 3_600_000);

    prisma.order.findMany
      .mockResolvedValueOnce([
        {
          id: 'newer-explicit',
          companyId: COMPANY_ID,
          channel: 'trendyol',
          externalOrderNo: 'TY-2',
          status: 'created',
          currency: 'TRY',
          total: new Prisma.Decimal('200.00'),
          orderedAt: twoDaysAgo,
          slaDeadline: explicitLater,
          netProfit: null,
          profitMargin: null,
          exceptionType: null,
          exceptionNote: null,
        },
        {
          id: 'old-null-sla',
          companyId: COMPANY_ID,
          channel: 'trendyol',
          externalOrderNo: 'TY-1',
          status: 'created',
          currency: 'TRY',
          total: new Prisma.Decimal('150.00'),
          orderedAt: elevenDaysAgo,
          slaDeadline: null,
          netProfit: null,
          profitMargin: null,
          exceptionType: null,
          exceptionNote: null,
        },
      ])
      .mockResolvedValueOnce([]);

    const res = await service.listExceptions(USER, {
      company_id: COMPANY_ID,
      page: 1,
      per_page: 20,
    });

    const firstCall = prisma.order.findMany.mock.calls[0]?.[0] as {
      take: number;
      orderBy: unknown;
      where: { OR: unknown[] };
    };
    expect(firstCall.take).toBe(500);
    expect(firstCall.orderBy).toEqual([{ orderedAt: 'asc' }, { id: 'asc' }]);
    expect(firstCall.where.OR).toEqual(
      expect.arrayContaining([expect.objectContaining({ slaDeadline: null })]),
    );

    expect(res.meta.total).toBe(2);
    expect(res.data.map((r) => r.id)).toEqual([
      'old-null-sla',
      'newer-explicit',
    ]);
    expect(res.data[0]?.exceptionType).toBe('SLA_CRITICAL');
    expect(res.data[0]?.slaDeadline).toEqual(shipByDeadline(elevenDaysAgo));
    expect(prisma.order.update).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('packingQueue computes effective deadline for NULL-deadline orders and sorts most urgent first', async () => {
    const { service, prisma } = makeService();
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    const oneHourAgo = new Date(Date.now() - 3_600_000);
    const laterDeadline = new Date(Date.now() + 5 * 3_600_000);

    prisma.order.findMany.mockResolvedValue([
      {
        id: 'o-newer',
        companyId: COMPANY_ID,
        channel: 'trendyol',
        externalOrderNo: 'TY-NEW',
        status: 'created',
        packStatus: 'PENDING',
        slaDeadline: laterDeadline,
        orderedAt: oneHourAgo,
        items: [],
      },
      {
        id: 'o-old-null',
        companyId: COMPANY_ID,
        channel: 'trendyol',
        externalOrderNo: 'TY-OLD',
        status: 'created',
        packStatus: 'PENDING',
        slaDeadline: null,
        orderedAt: tenDaysAgo,
        items: [],
      },
    ]);

    const rows = await service.packingQueue(USER, {
      company_id: COMPANY_ID,
      limit: 1,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('o-old-null');
    expect(rows[0]?.slaDeadline).toEqual(shipByDeadline(tenDaysAgo));
  });
});

describe('OrdersService.linkItem', () => {
  it.each(['delivered', 'cancelled'] as const)(
    'links an unlinked item on %s order, resets profit, audits, and does not reserve stock',
    async (status) => {
      const { service, prisma, tx, audit, reservations } = makeService();
      tx.order.findFirst.mockResolvedValue({
        id: ORDER_ID,
        companyId: COMPANY_ID,
        status,
        netProfit: new Prisma.Decimal('42.50'),
        exceptionType: null,
      });
      tx.orderItem.findFirst.mockResolvedValue({
        id: ITEM_ID,
        variantId: null,
      });
      prisma.order.findFirst.mockResolvedValue(detailRow({ status }));

      const res = await service.linkItem(USER, ORDER_ID, ITEM_ID, {
        variantId: VARIANT_ID,
      });

      expect(res.data.id).toBe(ORDER_ID);
      expect(tx.orderItem.updateMany).toHaveBeenCalledWith({
        where: { id: ITEM_ID, orderId: ORDER_ID, variantId: null },
        data: { variantId: VARIANT_ID },
      });
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: ORDER_ID, status },
        data: { netProfit: null, profitMargin: null },
      });
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          module: 'orders',
          entityType: 'Order',
          entityId: ORDER_ID,
          before: { itemId: ITEM_ID, variantId: null, netProfit: '42.50' },
          after: { itemId: ITEM_ID, variantId: VARIANT_ID, netProfit: null },
        }),
        tx,
      );
      expect(reservations.reserve).not.toHaveBeenCalled();
    },
  );

  it.each(['shipped', 'at_collection_point', 'undelivered'] as const)(
    'rejects linking on %s order with 409 ORDER_NOT_LINKABLE',
    async (status) => {
      const { service, tx } = makeService();
      tx.order.findFirst.mockResolvedValue({
        id: ORDER_ID,
        companyId: COMPANY_ID,
        status,
        netProfit: null,
        exceptionType: null,
      });

      await expect(
        service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
      ).rejects.toThrow(ConflictException);
    },
  );

  it('rejects already-linked item and concurrent update race with 409', async () => {
    const { service, tx } = makeService();
    tx.order.findFirst.mockResolvedValue({
      id: ORDER_ID,
      companyId: COMPANY_ID,
      status: 'delivered',
      netProfit: null,
      exceptionType: null,
    });
    tx.orderItem.findFirst.mockResolvedValue({
      id: ITEM_ID,
      variantId: VARIANT_ID_2,
    });
    await expect(
      service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
    ).rejects.toThrow(ConflictException);

    // Concurrent race: item looked null on read, but conditional UPDATE matched 0 rows.
    tx.orderItem.findFirst.mockResolvedValue({ id: ITEM_ID, variantId: null });
    tx.orderItem.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects missing, deleted or cross-company variant with 404', async () => {
    const { service, tx, products } = makeService();
    tx.order.findFirst.mockResolvedValue({
      id: ORDER_ID,
      companyId: COMPANY_ID,
      status: 'delivered',
      netProfit: null,
      exceptionType: null,
    });
    tx.orderItem.findFirst.mockResolvedValue({ id: ITEM_ID, variantId: null });
    products.variantsForOrder.mockResolvedValue([]);

    await expect(
      service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
    ).rejects.toThrow(NotFoundException);
  });

  it('enforces company write permission (404 when no role, 403 when read-only)', async () => {
    const { service, tx, access } = makeService();
    tx.order.findFirst.mockResolvedValue({
      id: ORDER_ID,
      companyId: COMPANY_ID,
      status: 'delivered',
      netProfit: null,
      exceptionType: null,
    });
    access.assertCompanyPermission.mockRejectedValueOnce(
      new NotFoundException('Firma bulunamadı'),
    );
    await expect(
      service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
    ).rejects.toThrow(NotFoundException);

    access.assertCompanyPermission.mockRejectedValueOnce(
      new ForbiddenException('Yetki yok'),
    );
    await expect(
      service.linkItem(USER, ORDER_ID, ITEM_ID, { variantId: VARIANT_ID }),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('OrdersService.autoLinkItems', () => {
  it('matches exact barcode or unique SKU, skips merchantSku and ambiguous matches, supports dry_run and live link', async () => {
    const { service, prisma, tx, products, audit } = makeService();
    prisma.orderItem.findMany.mockResolvedValue([
      { id: 'i-bc', orderId: 'o1', sku: 'merchantSku', barcode: 'BC-1' },
      { id: 'i-sku', orderId: 'o2', sku: 'sku-unique', barcode: null },
      { id: 'i-amb-diff', orderId: 'o3', sku: 'SKU-2', barcode: 'BC-1' },
      { id: 'i-amb-case', orderId: 'o4', sku: 'DUP', barcode: null },
      { id: 'i-placeholder', orderId: 'o5', sku: 'merchantSku', barcode: null },
      { id: 'i-none', orderId: 'o6', sku: 'NO-MATCH', barcode: 'BC-NONE' },
    ]);
    products.matchVariantsForChannel.mockResolvedValue([
      { id: VARIANT_ID, sku: 'V1-SKU', barcode: 'BC-1' },
      { id: VARIANT_ID_2, sku: 'SKU-2', barcode: 'BC-2' },
      { id: 'v-uniq', sku: 'SKU-UNIQUE', barcode: null },
      { id: 'v-dup-1', sku: 'dup', barcode: null },
      { id: 'v-dup-2', sku: 'DUP', barcode: null },
    ]);

    const dry = await service.autoLinkItems(USER, {
      company_id: COMPANY_ID,
      dry_run: true,
    });
    expect(dry.data).toEqual({
      matched: 2,
      linked: 0,
      ambiguous: 2,
      unmatched: 2,
      truncated: false,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();

    // Live run links via the shared linkOrderItemTx flow.
    tx.order.findFirst.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({
          id: where.id,
          companyId: COMPANY_ID,
          status: 'delivered',
          netProfit: null,
          exceptionType: null,
        }),
    );
    tx.orderItem.findFirst.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve({ id: where.id, variantId: null }),
    );
    products.variantsForOrder.mockImplementation(
      (_companyId: string, ids: string[]) =>
        Promise.resolve(
          ids.map((id) => ({ id, sku: 'S', name: 'P', vatRate: null })),
        ),
    );

    const live = await service.autoLinkItems(USER, {
      company_id: COMPANY_ID,
      dry_run: false,
    });
    expect(live.data).toEqual({
      matched: 2,
      linked: 2,
      ambiguous: 2,
      unmatched: 2,
      truncated: false,
    });
    expect(tx.orderItem.updateMany).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(prisma.orderItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 1000 }),
    );
  });

  it('reads only closed orders and goes on past a full batch without matches', async () => {
    const { service, prisma } = makeService();
    const batch = Array.from({ length: 1000 }, (_, i) => ({
      id: `a-${String(i).padStart(4, '0')}`,
      orderId: ORDER_ID,
      sku: 'merchantSku',
      barcode: null,
    }));
    prisma.orderItem.findMany
      .mockResolvedValueOnce(batch)
      .mockResolvedValueOnce([
        { id: 'b', orderId: ORDER_ID, sku: 'merchantSku', barcode: null },
      ]);
    const r = await service.autoLinkItems(USER, { company_id: COMPANY_ID });
    expect(r.data).toMatchObject({ unmatched: 1001, truncated: false });
    const calls = prisma.orderItem.findMany.mock.calls as unknown as [
      { where: { id?: unknown; order: { status: { in: string[] } } } },
    ][];
    expect(calls[1][0].where.id).toEqual({ gt: 'a-0999' });
    expect([...calls[0][0].where.order.status.in].sort()).toEqual([
      'cancelled',
      'delivered',
      'returned',
      'unsupplied',
    ]);
  });

  it('rejects unknown company or missing write permission', async () => {
    const { service, access, companies } = makeService();
    access.assertCompanyPermission.mockRejectedValueOnce(
      new ForbiddenException('Yetki yok'),
    );
    await expect(
      service.autoLinkItems(USER, { company_id: COMPANY_ID, dry_run: true }),
    ).rejects.toThrow(ForbiddenException);

    companies.namesByIds.mockResolvedValueOnce(new Map());
    await expect(
      service.autoLinkItems(USER, { company_id: COMPANY_ID, dry_run: true }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('Order item linking DTOs & route order', () => {
  it('validates LinkOrderItemDto and AutoLinkOrderItemsDto strictly', async () => {
    await expect(
      validationPipe.transform(
        { variantId: VARIANT_ID },
        { type: 'body', metatype: LinkOrderItemDto },
      ),
    ).resolves.toMatchObject({ variantId: VARIANT_ID });

    await expect(
      validationPipe.transform(
        { variantId: 'not-a-uuid' },
        { type: 'body', metatype: LinkOrderItemDto },
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      validationPipe.transform(
        { variantId: VARIANT_ID, extra: true },
        { type: 'body', metatype: LinkOrderItemDto },
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      validationPipe.transform(
        { company_id: COMPANY_ID, dry_run: false },
        { type: 'body', metatype: AutoLinkOrderItemsDto },
      ),
    ).resolves.toMatchObject({ company_id: COMPANY_ID, dry_run: false });

    await expect(
      validationPipe.transform(
        { company_id: 'bad', dry_run: 'yes' },
        { type: 'body', metatype: AutoLinkOrderItemsDto },
      ),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('declares items/auto-link before :id routes in OrdersController', () => {
    const methods = Object.getOwnPropertyNames(OrdersController.prototype);
    const autoLinkIdx = methods.indexOf('autoLinkItems');
    const linkItemIdx = methods.indexOf('linkItem');
    const reserveIdx = methods.indexOf('reserve');
    expect(autoLinkIdx).toBeGreaterThan(-1);
    expect(linkItemIdx).toBeGreaterThan(-1);
    expect(autoLinkIdx).toBeLessThan(linkItemIdx);
    expect(autoLinkIdx).toBeLessThan(reserveIdx);
    expect(
      Reflect.getMetadata('path', OrdersController.prototype.autoLinkItems),
    ).toBe('items/auto-link');
    expect(
      Reflect.getMetadata('path', OrdersController.prototype.linkItem),
    ).toBe(':id/items/:itemId/link');
  });
});
