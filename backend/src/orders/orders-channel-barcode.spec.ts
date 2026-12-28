import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { type ChannelPackage, OrdersService } from './orders.service.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);

function createdDetailRow(id: string) {
  return {
    id,
    companyId: 'c1',
    channel: 'trendyol',
    channelAccountId: 'acc1',
    externalOrderNo: '100/200',
    status: 'created',
    currency: 'TRY',
    subtotal: new Prisma.Decimal('100.00'),
    discountTotal: new Prisma.Decimal('0.00'),
    channelDiscountTotal: new Prisma.Decimal('0.00'),
    shippingTotal: new Prisma.Decimal('0.00'),
    total: new Prisma.Decimal('100.00'),
    orderedAt: new Date('2026-12-28T10:00:00Z'),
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
    createdAt: new Date('2026-12-28T10:00:00Z'),
    updatedAt: new Date('2026-12-28T10:00:00Z'),
    items: [],
    statusHistory: [],
  };
}

function build() {
  const order = {
    create: vi.fn().mockResolvedValue({ id: 'o1' }),
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn().mockResolvedValue(createdDetailRow('o1')),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const orderItem = {
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const tx = { order, orderItem };
  const prisma = {
    order,
    orderItem,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const reservations = {
    coveredLines: vi.fn().mockResolvedValue(new Set()),
    reserve: vi.fn(),
    release: vi.fn(),
    consume: vi.fn(),
  };
  const inventory = {
    usesStock: vi.fn().mockResolvedValue(false),
    defaultWarehouse: vi.fn().mockResolvedValue(null),
  };
  const svc = new OrdersService(
    prisma as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
    reservations as never,
    inventory as never,
    {} as never,
  );
  return { svc, order, orderItem, tx, audit, reservations, inventory };
}

function makePkg(over: Partial<ChannelPackage> = {}): ChannelPackage {
  return {
    companyId: 'c1',
    channel: 'trendyol',
    channelAccountId: 'acc1',
    externalOrderNo: '100/200',
    status: 'created',
    currency: 'TRY',
    subtotal: '100.00',
    discountTotal: '0.00',
    channelDiscountTotal: '0.00',
    total: '100.00',
    orderedAt: new Date('2026-12-28T10:00:00Z'),
    lines: [
      {
        externalLineId: 'L1',
        barcode: '8690001',
        productBarcode: '8690001',
        sku: 'SKU1',
        name: 'Kalem',
        quantity: 1,
        unitPrice: '100.00',
        discount: '0.00',
        vatRate: '20.00',
        lineTotal: '100.00',
      },
    ],
    ...over,
  };
}

describe('OrdersService channel line barcode storage and backfill', () => {
  it('stores normalized productBarcode on creation (trim, blank -> null, 100-char cap)', async () => {
    const { svc, order } = build();
    const longCode = 'B'.repeat(120);
    const pkg = makePkg({
      lines: [
        {
          externalLineId: 'L1',
          barcode: 'MATCH-1',
          productBarcode: '  8690001  ',
          sku: 'SKU1',
          name: 'Ürün 1',
          quantity: 1,
          unitPrice: '50.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '50.00',
        },
        {
          externalLineId: 'L2',
          barcode: 'MATCH-2',
          productBarcode: '   ',
          sku: 'SKU2',
          name: 'Ürün 2',
          quantity: 1,
          unitPrice: '25.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '25.00',
        },
        {
          externalLineId: 'L3',
          barcode: 'MATCH-3',
          productBarcode: longCode,
          sku: 'SKU3',
          name: 'Ürün 3',
          quantity: 1,
          unitPrice: '25.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '25.00',
        },
      ],
    });

    const result = await run(() =>
      svc.applyChannelPackage(pkg, {
        claim: async () => ({
          decision: 'created',
          refId: 'r1',
          localId: null,
          needsImport: true,
        }),
        link: vi.fn().mockResolvedValue(undefined),
        variantIdsByBarcode: new Map(),
        syncJobId: 'job1',
      }),
    );

    expect(result).toBe('created');
    const createdItems = (
      order.create.mock.calls[0][0] as {
        data: { items: { create: { barcode: string | null }[] } };
      }
    ).data.items.create;
    expect(createdItems.map((i) => i.barcode)).toEqual([
      '8690001',
      null,
      'B'.repeat(100),
    ]);
  });

  it('never copies matching-key line.barcode into order_items.barcode when productBarcode is absent', async () => {
    const { svc, order } = build();
    const pkg = makePkg({
      channel: 'hepsiburada',
      lines: [
        {
          externalLineId: 'HB-L1',
          barcode: 'HBV00001234',
          sku: 'SKU1',
          name: 'Kalem',
          quantity: 1,
          unitPrice: '100.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '100.00',
        },
      ],
    });

    await run(() =>
      svc.applyChannelPackage(pkg, {
        claim: async () => ({
          decision: 'created',
          refId: 'r1',
          localId: null,
          needsImport: true,
        }),
        link: vi.fn().mockResolvedValue(undefined),
        variantIdsByBarcode: new Map([['HBV00001234', 'v1']]),
        syncJobId: 'job1',
      }),
    );

    const createdItems = (
      order.create.mock.calls[0][0] as {
        data: {
          items: {
            create: { variantId: string | null; barcode: string | null }[];
          };
        };
      }
    ).data.items.create;
    expect(createdItems[0]).toMatchObject({
      variantId: 'v1',
      barcode: null,
    });
  });

  it('backfills NULL barcodes on unchanged open packages without touching status or stock', async () => {
    const { svc, order, orderItem, reservations } = build();
    orderItem.findMany.mockResolvedValueOnce([{ externalLineId: 'L1' }]);
    orderItem.updateMany.mockResolvedValueOnce({ count: 1 });

    const pkg = makePkg({
      status: 'created',
      lines: [
        {
          externalLineId: 'L1',
          barcode: '8690001',
          productBarcode: ' 8690001 ',
          sku: '8690001',
          name: 'Kalem',
          quantity: 1,
          unitPrice: '100.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '100.00',
        },
        {
          externalLineId: 'L2',
          barcode: '8690002',
          productBarcode: '8690002',
          sku: '8690002',
          name: 'Silgi',
          quantity: 1,
          unitPrice: '10.00',
          discount: '0.00',
          vatRate: '20.00',
          lineTotal: '10.00',
        },
      ],
    });

    const result = await run(() =>
      svc.applyChannelPackage(pkg, {
        claim: async () => ({
          decision: 'unchanged',
          refId: 'r1',
          localId: 'o1',
          needsImport: false,
        }),
        link: vi.fn().mockResolvedValue(undefined),
        variantIdsByBarcode: new Map(),
        syncJobId: 'job1',
      }),
    );

    expect(result).toBe('unchanged');
    expect(orderItem.findMany).toHaveBeenCalledWith({
      where: {
        orderId: 'o1',
        barcode: null,
        externalLineId: { in: ['L1', 'L2'] },
      },
      select: { externalLineId: true },
    });
    expect(orderItem.updateMany).toHaveBeenCalledTimes(1);
    expect(orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 'o1', externalLineId: 'L1', barcode: null },
      data: { barcode: '8690001' },
    });
    expect(order.update).not.toHaveBeenCalled();
    expect(order.updateMany).not.toHaveBeenCalled();
    expect(reservations.reserve).not.toHaveBeenCalled();
    expect(reservations.release).not.toHaveBeenCalled();
    expect(reservations.consume).not.toHaveBeenCalled();
  });

  it('skips updates on unchanged packages whose barcodes are already populated', async () => {
    const { svc, orderItem } = build();
    orderItem.findMany.mockResolvedValueOnce([]);

    const result = await run(() =>
      svc.applyChannelPackage(makePkg(), {
        claim: async () => ({
          decision: 'unchanged',
          refId: 'r1',
          localId: 'o1',
          needsImport: false,
        }),
        link: vi.fn().mockResolvedValue(undefined),
        variantIdsByBarcode: new Map(),
        syncJobId: 'job1',
      }),
    );

    expect(result).toBe('unchanged');
    expect(orderItem.findMany).toHaveBeenCalledTimes(1);
    expect(orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('skips barcode queries completely when channel lines carry no productBarcode', async () => {
    const { svc, orderItem } = build();
    const pkg = makePkg({
      channel: 'n11',
      lines: [
        {
          externalLineId: 'N1',
          barcode: 'N11-ID-1',
          sku: 'SKU1',
          name: 'Kalem',
          quantity: 1,
          unitPrice: '100.00',
          discount: '0.00',
          vatRate: null,
          lineTotal: '100.00',
        },
      ],
    });

    const result = await run(() =>
      svc.applyChannelPackage(pkg, {
        claim: async () => ({
          decision: 'unchanged',
          refId: 'r1',
          localId: 'o1',
          needsImport: false,
        }),
        link: vi.fn().mockResolvedValue(undefined),
        variantIdsByBarcode: new Map(),
        syncJobId: 'job1',
      }),
    );

    expect(result).toBe('unchanged');
    expect(orderItem.findMany).not.toHaveBeenCalled();
    expect(orderItem.updateMany).not.toHaveBeenCalled();
  });

  it('backfills missing barcodes on updated packages as well', async () => {
    const { svc, order, orderItem } = build();
    order.findFirst.mockResolvedValueOnce({
      id: 'o1',
      status: 'created',
      companyId: 'c1',
    });
    orderItem.findMany.mockResolvedValueOnce([{ externalLineId: 'L1' }]);
    orderItem.updateMany.mockResolvedValueOnce({ count: 1 });

    const result = await run(() =>
      svc.applyChannelPackage(
        makePkg({
          cargo: {
            provider: 'Yurtiçi Kargo',
            trackingNo: 'YK123',
            trackingUrl: null,
          },
        }),
        {
          claim: async () => ({
            decision: 'updated',
            refId: 'r1',
            localId: 'o1',
            needsImport: false,
          }),
          link: vi.fn().mockResolvedValue(undefined),
          variantIdsByBarcode: new Map(),
          syncJobId: 'job1',
        },
      ),
    );

    expect(result).toBe('updated');
    expect(orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 'o1', externalLineId: 'L1', barcode: null },
      data: { barcode: '8690001' },
    });
  });
});
