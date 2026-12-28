import { describe, expect, it, vi } from 'vitest';
import { parsePackagePage } from '../channels/trendyol.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  packageHash,
  parseOrdersPayload,
  TrendyolOrdersSync,
} from './trendyol-orders.sync.js';

const raw = (over: Record<string, unknown> = {}) => ({
  id: 3001,
  orderNumber: '10001',
  shipmentPackageStatus: 'Created',
  orderDate: 1_764_000_000_000,
  lastModifiedDate: 1_764_000_100_000,
  currencyCode: 'TRY',
  grossAmount: 200,
  totalDiscount: 20,
  totalTyDiscount: 5,
  totalPrice: 175,
  lines: [
    {
      id: 501,
      barcode: 'B1',
      merchantSku: 'SKU1',
      productName: 'Kalem',
      quantity: 2,
      amount: 100,
      discount: 20,
      price: 90,
      vatBaseAmount: 20,
    },
  ],
  ...over,
});

describe('parsePackagePage', () => {
  it('maps a package and its lines', () => {
    const page = parsePackagePage({ content: [raw()], totalPages: 1 });
    expect(page.invalid).toBe(0);
    const p = page.items[0];
    expect(p).toMatchObject({
      packageId: '3001',
      orderNumber: '10001',
      status: 'created',
      currency: 'TRY',
      subtotal: '200.00',
      discountTotal: '20.00',
      channelDiscountTotal: '5.00',
      total: '175.00',
    });
    expect(p.lines[0]).toEqual({
      externalLineId: '501',
      barcode: 'B1',
      sku: 'SKU1',
      name: 'Kalem',
      quantity: 2,
      unitPrice: '100.00',
      discount: '20.00',
      vatRate: '20.00',
      lineTotal: '180.00',
    });
  });

  it('maps every Trendyol status, case-insensitive', () => {
    const page = parsePackagePage({
      content: [
        raw({ shipmentPackageStatus: 'AtCollectionPoint' }),
        raw({ shipmentPackageStatus: 'UnDelivered' }),
        raw({ shipmentPackageStatus: 'UnSupplied' }),
      ],
    });
    expect(page.items.map((i) => i.status)).toEqual([
      'at_collection_point',
      'undelivered',
      'unsupplied',
    ]);
  });

  it('counts invalid packages instead of failing', () => {
    const page = parsePackagePage({
      content: [
        raw({ shipmentPackageStatus: 'Teleported' }),
        raw({ lines: [] }),
        raw({ totalPrice: -1 }),
        raw({ lines: [{ id: 1, quantity: 0, amount: 1, price: 1 }] }),
        null,
        raw(),
      ],
    });
    expect(page.invalid).toBe(5);
    expect(page.items).toHaveLength(1);
  });

  it('uses barcode as sku when merchantSku is blank or literal "merchantSku" (case-insensitive)', () => {
    const line = (over: Record<string, unknown>) => ({
      id: 501,
      barcode: '8690001',
      merchantSku: 'merchantSku',
      productName: 'Kalem',
      quantity: 1,
      amount: 100,
      discount: 0,
      price: 100,
      vatBaseAmount: 20,
      ...over,
    });
    const page = parsePackagePage({
      content: [
        raw({
          lines: [
            line({ id: 501, merchantSku: 'merchantSku', barcode: '8690001' }),
            line({ id: 502, merchantSku: 'MERCHANTSKU', barcode: '8690002' }),
            line({ id: 503, merchantSku: ' MerchantSku ', barcode: '8690003' }),
            line({ id: 504, merchantSku: '   ', barcode: '8690004' }),
            line({ id: 505, merchantSku: null, barcode: '8690005' }),
            line({ id: 506, merchantSku: 'merchantSku', barcode: null }),
            line({ id: 507, merchantSku: 'merchantSku-1', barcode: '8690007' }),
          ],
        }),
      ],
      totalPages: 1,
    });
    expect(page.items[0].lines.map((l) => l.sku)).toEqual([
      '8690001',
      '8690002',
      '8690003',
      '8690004',
      '8690005',
      '506',
      'merchantSku-1',
    ]);
  });

  it('rejects a body without content', () => {
    expect(() => parsePackagePage({})).toThrow();
  });
});

describe('parseOrdersPayload', () => {
  it('accepts 1–14 days only', () => {
    expect(parseOrdersPayload({ days: 14 })).toEqual({ days: 14 });
    for (const bad of [{ days: 0 }, { days: 15 }, { days: 1.5 }, {}, null]) {
      expect(() => parseOrdersPayload(bad)).toThrow();
    }
  });
});

describe('packageHash', () => {
  it('changes with the status', () => {
    const [a] = parsePackagePage({ content: [raw()] }).items;
    const [b] = parsePackagePage({
      content: [raw({ shipmentPackageStatus: 'Shipped' })],
    }).items;
    expect(packageHash(a)).not.toBe(packageHash(b));
  });

  it('is unaffected by sku placeholder replacement so old packages stay unchanged', () => {
    const [withRealSku] = parsePackagePage({ content: [raw()] }).items;
    const [withPlaceholder] = parsePackagePage({
      content: [
        raw({
          lines: [
            {
              id: 501,
              barcode: 'B1',
              merchantSku: 'merchantSku',
              productName: 'Kalem',
              quantity: 2,
              amount: 100,
              discount: 20,
              price: 90,
              vatBaseAmount: 20,
            },
          ],
        }),
      ],
    }).items;
    expect(withPlaceholder.lines[0].sku).toBe('B1');
    expect(packageHash(withPlaceholder)).toBe(packageHash(withRealSku));
  });
});

function setup(result: string, liveCallsAllowed = true) {
  const page = parsePackagePage({ content: [raw()], totalPages: 1 });
  const adapter = {
    listShipmentPackages: vi.fn(() => Promise.resolve(page)),
  };
  const orders = {
    applyChannelPackage: vi.fn(
      async (
        _pkg: unknown,
        deps: { claim: (tx: unknown) => Promise<unknown> },
      ) => {
        await deps.claim({});
        return result;
      },
    ),
  };
  const refs = {
    localIdsByExternal: vi.fn(() => Promise.resolve(new Map([['B1', 'v1']]))),
  };
  const stats = emptyStats();
  const ctx = {
    companyId: 'c',
    channelAccountId: 'acc',
    channel: 'trendyol',
    syncJobId: 'j',
    credentials: {},
    liveCallsAllowed,
    stats,
    takeRate: vi.fn(() => Promise.resolve()),
    claim: vi.fn(() => {
      stats.processed += 1;
      stats.updated += 1;
      return Promise.resolve({
        decision: 'updated',
        refId: 'r',
        localId: 'o1',
        needsImport: false,
      });
    }),
    linkLocal: vi.fn(),
  } as unknown as SyncContext;
  const svc = new TrendyolOrdersSync(
    { registerKind: vi.fn() } as never,
    orders as never,
    refs as never,
    adapter as never,
  );
  return { svc, ctx, orders, adapter, refs };
}

describe('TrendyolOrdersSync', () => {
  it('refuses to run without live calls', async () => {
    const { svc, ctx, adapter } = setup('created', false);
    await expect(svc.run(ctx, 3)).rejects.toThrow();
    expect(adapter.listShipmentPackages).not.toHaveBeenCalled();
  });

  it('queries the window and passes the package with matched variants', async () => {
    const { svc, ctx, orders, adapter } = setup('created');
    const now = new Date('2026-11-27T12:00:00Z');
    await svc.run(ctx, 3, now);
    const [, start, end] = adapter.listShipmentPackages.mock
      .calls[0] as unknown as [unknown, Date, Date];
    expect(end).toEqual(now);
    expect(now.getTime() - start.getTime()).toBe(3 * 86_400_000);
    const [pkg, deps] = orders.applyChannelPackage.mock.calls[0] as unknown as [
      {
        externalOrderNo: string;
        channelAccountId: string;
        lines: { barcode: string | null; productBarcode?: string | null }[];
      },
      { variantIdsByBarcode: Map<string, string> },
    ];
    expect(pkg.externalOrderNo).toBe('10001/3001');
    expect(pkg.channelAccountId).toBe('acc');
    expect(pkg.lines[0].productBarcode).toBe('B1');
    expect(deps.variantIdsByBarcode.get('B1')).toBe('v1');
  });

  it('undoes claim counters when the status change is refused', async () => {
    const { svc, ctx } = setup('status_refused');
    await svc.run(ctx, 1);
    expect(ctx.stats).toMatchObject({
      processed: 0,
      updated: 0,
      statusRefused: 1,
    });
  });

  it('counts status changes and unreserved new orders', async () => {
    const a = setup('status_changed');
    await a.svc.run(a.ctx, 1);
    expect(a.ctx.stats.statusChanged).toBe(1);
    const b = setup('created_unreserved');
    await b.svc.run(b.ctx, 1);
    expect(b.ctx.stats).toMatchObject({ unreserved: 1, linesUnmatched: 0 });
  });

  it('counts lines linked after the import', async () => {
    const { svc, ctx, orders } = setup('unchanged');
    orders.applyChannelPackage.mockImplementationOnce(((
      _pkg: unknown,
      deps: { onLinesLinked?: (n: number) => void },
    ) => {
      deps.onLinesLinked?.(2);
      return Promise.resolve('unchanged');
    }) as never);
    await svc.run(ctx, 1);
    expect(ctx.stats.linesLinked).toBe(2);
  });
});

describe('cargo (SHP-02)', () => {
  const one = (over: Record<string, unknown>) =>
    parsePackagePage({ content: [raw(over)], totalPages: 1 }).items[0];

  it('maps provider, tracking number and an https link', () => {
    expect(
      one({
        cargoProviderName: 'Trendyol Express Marketplace',
        cargoTrackingNumber: 7330012345678,
        cargoTrackingLink: 'https://kargotakip.trendyol.com/?token=x',
      }).cargo,
    ).toEqual({
      provider: 'Trendyol Express Marketplace',
      trackingNo: '7330012345678',
      trackingUrl: 'https://kargotakip.trendyol.com/?token=x',
    });
  });

  it('is null without a tracking number; drops bad numbers and non-https links', () => {
    expect(one({ cargoProviderName: 'Aras' }).cargo).toBeNull();
    expect(one({ cargoTrackingNumber: 'a b/../c' }).cargo).toBeNull();
    expect(one({ cargoTrackingNumber: 0 }).cargo).toBeNull();
    expect(
      one({ cargoTrackingNumber: '733-1', cargoTrackingLink: 'http://x.test' })
        .cargo,
    ).toEqual({ provider: null, trackingNo: '733-1', trackingUrl: null });
    expect(
      one({
        cargoTrackingNumber: '1',
        cargoTrackingLink: 'javascript:alert(1)',
      }).cargo?.trackingUrl,
    ).toBeNull();
    // Accepted by `new URL` but rejected by the orders_cargo_valid CHECK.
    for (const link of [
      'https:foo.test',
      'HTTPS://x.test',
      'https://x.test/a b',
      `https://x.test/${'a'.repeat(500)}`,
    ]) {
      expect(
        one({ cargoTrackingNumber: '1', cargoTrackingLink: link }).cargo
          ?.trackingUrl,
      ).toBeNull();
    }
  });

  it('a new tracking number changes the package hash', () => {
    expect(packageHash(one({}))).not.toBe(
      packageHash(one({ cargoTrackingNumber: 1 })),
    );
  });
});

describe('parseCustomer (CRM-01)', () => {
  it('reads the Trendyol customer and addresses, none without a customer id', () => {
    const page = parsePackagePage({
      content: [
        raw({
          customerId: 777,
          customerFirstName: 'Ayşe',
          customerLastName: 'Yılmaz',
          customerEmail: 'pf+x@trendyolmail.com',
          shipmentAddress: {
            firstName: 'Ayşe',
            lastName: 'Yılmaz',
            address1: 'Atatürk Cad. 1',
            city: 'İstanbul',
            district: 'Kadıköy',
            postalCode: '34710',
            phone: '05321234567',
          },
          invoiceAddress: {
            fullName: 'Ayşe Yılmaz',
            fullAddress: 'Atatürk Cad. 1 Kadıköy',
            city: 'İstanbul',
            district: 'Kadıköy',
            taxNumber: '12345678901',
          },
        }),
        raw(),
      ],
    });
    expect(page.items[0].customer).toEqual({
      externalCustomerId: '777',
      city: 'İstanbul',
      district: 'Kadıköy',
      pii: {
        firstName: 'Ayşe',
        lastName: 'Yılmaz',
        email: 'pf+x@trendyolmail.com',
        phone: '05321234567',
        shipping: {
          fullName: 'Ayşe Yılmaz',
          address: 'Atatürk Cad. 1',
          city: 'İstanbul',
          district: 'Kadıköy',
          postalCode: '34710',
          phone: '05321234567',
        },
        invoice: {
          fullName: 'Ayşe Yılmaz',
          address: 'Atatürk Cad. 1 Kadıköy',
          city: 'İstanbul',
          district: 'Kadıköy',
          postalCode: null,
          phone: null,
          company: null,
          taxNumber: '12345678901',
          taxOffice: null,
        },
      },
    });
    expect(page.items[1].customer).toBeNull();
  });
});
