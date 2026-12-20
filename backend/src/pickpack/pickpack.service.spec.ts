import { describe, expect, it, vi } from 'vitest';
import { TenantContext } from '../tenancy/tenant-context.js';
import { lineTargets, PickPackService } from './pickpack.service.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const user = { sub: 'u1' } as never;
const run = <T>(fn: () => Promise<T>) => TenantContext.run(TENANT, fn);

describe('lineTargets', () => {
  it('uses the variant barcode, falls back to sku and merges equal codes', () => {
    const t = lineTargets(
      [
        { sku: 'A', quantity: 1, variantId: 'v1' },
        { sku: 'A', quantity: 2, variantId: 'v1' },
        { sku: 'B-SKU', quantity: 1, variantId: null },
        { sku: 'C', quantity: 1, variantId: 'v3' },
      ],
      new Map([
        ['v1', '8690001'],
        ['v3', null],
      ]),
    );
    expect(t).toEqual([
      { sku: 'A', barcode: '8690001', requiredQty: 3 },
      { sku: 'B-SKU', barcode: 'B-SKU', requiredQty: 1 },
      { sku: 'C', barcode: 'C', requiredQty: 1 },
    ]);
  });
});

function build(
  items: {
    id: string;
    barcode: string;
    requiredQty: number;
    scannedQty: number;
  }[],
) {
  const store = items.map((i) => ({ ...i }));
  const tx = {
    packSession: {
      findFirst: vi.fn().mockResolvedValue({ id: 's1', items: store }),
      create: vi.fn(),
      update: vi.fn(),
    },
    packSessionItem: {
      updateMany: vi.fn(async ({ where, data }: never) => {
        const w = where as { id: string; scannedQty: { lt: number } };
        const row = store.find((i) => i.id === w.id)!;
        if (row.scannedQty >= w.scannedQty.lt) return { count: 0 };
        row.scannedQty += (
          data as { scannedQty: { increment: number } }
        ).scannedQty.increment;
        return { count: 1 };
      }),
      findMany: vi.fn(async () => store.map((i) => ({ sku: i.barcode, ...i }))),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  const orders = {
    packableOrder: vi.fn().mockResolvedValue({
      id: 'o1',
      companyId: 'c1',
      items: items.map((i) => ({
        sku: i.barcode,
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
  return { svc, tx, orders, audit };
}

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
});
