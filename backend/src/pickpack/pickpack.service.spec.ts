import { describe, expect, it, vi } from 'vitest';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  lineTargets,
  type PackLineItemInput,
  PickPackService,
} from './pickpack.service.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const user = { sub: 'u1' } as never;
const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);

describe('lineTargets', () => {
  it('uses variant barcode, then line barcode, falls back to sku and merges equal codes', () => {
    const t = lineTargets(
      [
        {
          sku: 'A',
          barcode: 'ITEM-A',
          name: 'Ürün A',
          quantity: 1,
          variantId: 'v1',
        },
        {
          sku: 'A',
          barcode: 'ITEM-A',
          name: 'Ürün A',
          quantity: 2,
          variantId: 'v1',
        },
        {
          sku: 'B-SKU',
          barcode: '8690002',
          name: 'Ürün B',
          quantity: 1,
          variantId: null,
        },
        {
          sku: 'C',
          barcode: null,
          name: 'Ürün C',
          quantity: 1,
          variantId: 'v3',
        },
        {
          sku: 'D',
          barcode: '   ',
          quantity: 1,
          variantId: 'v4',
        },
      ],
      new Map([
        ['v1', '8690001'],
        ['v3', null],
        ['v4', '   '],
      ]),
    );
    expect(t).toEqual([
      { sku: 'A', barcode: '8690001', name: 'Ürün A', requiredQty: 3 },
      { sku: 'B-SKU', barcode: '8690002', name: 'Ürün B', requiredQty: 1 },
      { sku: 'C', barcode: 'C', name: 'Ürün C', requiredQty: 1 },
      { sku: 'D', barcode: 'D', name: 'D', requiredQty: 1 },
    ]);
  });

  it('keeps two products with the same "merchantSku" separate with their own barcodes and names', () => {
    const t = lineTargets(
      [
        {
          sku: 'merchantSku',
          barcode: '8690000000001',
          name: 'Kırmızı Tişört',
          quantity: 1,
          variantId: null,
        },
        {
          sku: 'merchantSku',
          barcode: '8690000000002',
          name: 'Mavi Pantolon',
          quantity: 2,
          variantId: null,
        },
      ],
      new Map(),
    );
    expect(t).toEqual([
      {
        sku: 'merchantSku',
        barcode: '8690000000001',
        name: 'Kırmızı Tişört',
        requiredQty: 1,
      },
      {
        sku: 'merchantSku',
        barcode: '8690000000002',
        name: 'Mavi Pantolon',
        requiredQty: 2,
      },
    ]);
  });
});

interface SessionItemRow {
  id: string;
  sku: string;
  barcode: string;
  requiredQty: number;
  scannedQty: number;
}

function build(
  items: {
    id: string;
    sku?: string;
    barcode: string;
    requiredQty: number;
    scannedQty: number;
  }[],
  orderItems?: PackLineItemInput[],
) {
  let store: SessionItemRow[] = items.map((i) => ({
    sku: i.sku ?? i.barcode,
    ...i,
  }));
  let nextId = 1;
  const tx = {
    packSession: {
      findFirst: vi.fn(async () => ({ id: 's1', items: store })),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    packSessionItem: {
      deleteMany: vi.fn(async ({ where }: never) => {
        expect(where).toEqual({ sessionId: 's1' });
        const count = store.length;
        store = [];
        return { count };
      }),
      createMany: vi.fn(async ({ data }: never) => {
        const rows = data as {
          sku: string;
          barcode: string;
          requiredQty: number;
          scannedQty?: number;
        }[];
        for (const row of rows) {
          store.push({
            id: `new-${nextId++}`,
            sku: row.sku,
            barcode: row.barcode,
            requiredQty: row.requiredQty,
            scannedQty: row.scannedQty ?? 0,
          });
        }
        return { count: rows.length };
      }),
      updateMany: vi.fn(async ({ where, data }: never) => {
        const w = where as { id: string; scannedQty: { lt: number } };
        const row = store.find((i) => i.id === w.id);
        if (!row || row.scannedQty >= w.scannedQty.lt) return { count: 0 };
        row.scannedQty += (
          data as { scannedQty: { increment: number } }
        ).scannedQty.increment;
        return { count: 1 };
      }),
      findMany: vi.fn(async () => store.map((i) => ({ ...i }))),
    },
  };
  const prisma = {
    packSession: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  const orders = {
    packingQueue: vi.fn().mockResolvedValue([]),
    packableOrder: vi.fn().mockResolvedValue({
      id: 'o1',
      companyId: 'c1',
      items:
        orderItems ??
        items.map((i) => ({
          sku: i.sku ?? i.barcode,
          barcode: null,
          name: i.sku ?? i.barcode,
          quantity: i.requiredQty,
          variantId: null,
        })),
    }),
    setPackStatus: vi.fn(),
  };
  const products = { barcodes: vi.fn().mockResolvedValue(new Map()) };
  const audit = { record: vi.fn() };
  const svc = new PickPackService(
    prisma as never,
    orders as never,
    products as never,
    audit as never,
  );
  return { svc, tx, prisma, orders, audit };
}

describe('PickPackService.queue', () => {
  it('returns distinct product names when two lines share the same placeholder sku', async () => {
    const { svc, orders } = build([]);
    orders.packingQueue.mockResolvedValue([
      {
        id: 'o1',
        companyId: 'c1',
        channel: 'trendyol',
        externalOrderNo: '100/200',
        status: 'created',
        packStatus: 'IN_QUEUE',
        slaDeadline: null,
        items: [
          {
            sku: 'merchantSku',
            barcode: '8690001',
            name: 'Kırmızı Tişört',
            quantity: 1,
            variantId: null,
          },
          {
            sku: 'merchantSku',
            barcode: '8690002',
            name: 'Mavi Pantolon',
            quantity: 1,
            variantId: null,
          },
        ],
      },
    ]);

    const res = await run(() => svc.queue(user, { limit: 30 }));
    expect(res.data[0].lines).toEqual([
      {
        sku: 'merchantSku',
        barcode: '8690001',
        name: 'Kırmızı Tişört',
        requiredQty: 1,
        scannedQty: 0,
      },
      {
        sku: 'merchantSku',
        barcode: '8690002',
        name: 'Mavi Pantolon',
        requiredQty: 1,
        scannedQty: 0,
      },
    ]);
  });
});

describe('PickPackService.scan', () => {
  it('rejects a barcode that is not on the order and changes nothing', async () => {
    const { svc, tx } = build([
      { id: 'i1', barcode: 'A', requiredQty: 1, scannedQty: 0 },
    ]);
    await expect(
      run(() => svc.scan(user, { orderId: 'o1', barcode: 'ZZZ' })),
    ).rejects.toMatchObject({
      response: { code: 'WRONG_BARCODE' },
    });
    expect(tx.packSessionItem.updateMany).not.toHaveBeenCalled();
  });

  it('counts a scan and stays open while lines remain', async () => {
    const { svc, tx, orders } = build([
      { id: 'i1', barcode: 'A', requiredQty: 2, scannedQty: 0 },
      { id: 'i2', barcode: 'B', requiredQty: 1, scannedQty: 0 },
    ]);
    const r = await run(() =>
      svc.scan(user, { orderId: 'o1', barcode: ' A ' }),
    );
    expect(r.data).toMatchObject({
      status: 'MATCHED',
      completed: false,
      labelTriggered: false,
      invoiceTriggered: false,
    });
    expect(tx.packSessionItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.packSession.update).not.toHaveBeenCalled();
    expect(orders.setPackStatus).not.toHaveBeenCalled();
  });

  it('completes the session on the last scan: PACKED, audit, nothing triggered', async () => {
    const { svc, tx, orders, audit } = build([
      { id: 'i1', barcode: 'A', requiredQty: 1, scannedQty: 0 },
    ]);
    const r = await run(() => svc.scan(user, { orderId: 'o1', barcode: 'A' }));
    expect(r.data.completed).toBe(true);
    expect(tx.packSession.update.mock.calls[0][0].data.status).toBe(
      'COMPLETED',
    );
    expect(orders.setPackStatus).toHaveBeenCalledWith('o1', 'PACKED', tx);
    expect(audit.record).toHaveBeenCalledOnce();
  });

  it('refuses an extra scan of a finished line (409)', async () => {
    const { svc } = build([
      { id: 'i1', barcode: 'A', requiredQty: 1, scannedQty: 1 },
      { id: 'i2', barcode: 'B', requiredQty: 1, scannedQty: 0 },
    ]);
    await expect(
      run(() => svc.scan(user, { orderId: 'o1', barcode: 'A' })),
    ).rejects.toMatchObject({
      response: { code: 'ALREADY_SCANNED' },
    });
  });

  const mixed: PackLineItemInput[] = [
    { sku: 'A', barcode: 'A1', name: 'Kalem', quantity: 2, variantId: null },
    {
      sku: 'merchantSku',
      barcode: '8690002',
      name: 'Mavi Pantolon',
      quantity: 1,
      variantId: null,
    },
  ];
  const started = [
    { id: 'i1', sku: 'A', barcode: 'A1', requiredQty: 2, scannedQty: 2 },
    {
      id: 'i2',
      sku: 'merchantSku',
      barcode: 'merchantSku',
      requiredQty: 1,
      scannedQty: 0,
    },
  ];

  it('rebuilds a started session when a barcode arrived later and keeps finished counts', async () => {
    const { svc, tx, orders } = build(started, mixed);
    const r = await run(() =>
      svc.scan(user, { orderId: 'o1', barcode: '8690002' }),
    );
    expect(r.data.completed).toBe(true);
    expect(r.data.lines).toEqual([
      expect.objectContaining({ barcode: 'A1', requiredQty: 2, scannedQty: 2 }),
      expect.objectContaining({ barcode: '8690002', scannedQty: 1 }),
    ]);
    expect(orders.setPackStatus).toHaveBeenCalledWith('o1', 'PACKED', tx);
  });

  it('asks to rescan a line whose old code disappeared', async () => {
    const { svc } = build(
      [
        {
          id: 'i1',
          sku: 'merchantSku',
          barcode: 'merchantSku',
          requiredQty: 2,
          scannedQty: 1,
        },
      ],
      [
        { sku: 'merchantSku', barcode: '1', quantity: 1, variantId: null },
        { sku: 'merchantSku', barcode: '2', quantity: 1, variantId: null },
      ],
    );
    const r = await run(() => svc.scan(user, { orderId: 'o1', barcode: '1' }));
    expect(r.data.completed).toBe(false);
    expect(r.data.lines.map((l) => [l.barcode, l.scannedQty])).toEqual([
      ['1', 1],
      ['2', 0],
    ]);
  });

  it('locks the session before it reads the lines and does not touch matching lines', async () => {
    const { svc, tx } = build([
      { id: 'i1', barcode: 'A', requiredQty: 2, scannedQty: 1 },
    ]);
    await run(() => svc.scan(user, { orderId: 'o1', barcode: 'A' }));
    expect(tx.packSession.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.packSessionItem.findMany.mock.invocationCallOrder[0],
    );
    expect(tx.packSessionItem.deleteMany).not.toHaveBeenCalled();
  });

  it('returns CONCURRENT_UPDATE when another scan finished the session first', async () => {
    const { svc, tx } = build(started, mixed);
    tx.packSession.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      run(() => svc.scan(user, { orderId: 'o1', barcode: '8690002' })),
    ).rejects.toMatchObject({ response: { code: 'CONCURRENT_UPDATE' } });
    expect(tx.packSessionItem.deleteMany).not.toHaveBeenCalled();
  });

  it('matches codes longer than the stored 50 characters', async () => {
    const long = 'S'.repeat(60);
    const { svc } = build(
      [
        {
          id: 'i1',
          sku: long,
          barcode: 'S'.repeat(50),
          requiredQty: 1,
          scannedQty: 0,
        },
      ],
      [{ sku: long, barcode: null, quantity: 1, variantId: null }],
    );
    const r = await run(() => svc.scan(user, { orderId: 'o1', barcode: long }));
    expect(r.data.completed).toBe(true);
  });
});
