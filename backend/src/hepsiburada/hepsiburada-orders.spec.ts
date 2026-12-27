import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  formatHbDate,
  HepsiburadaAdapter,
} from '../channels/hepsiburada.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  HepsiburadaOrdersSync,
  orderHash,
  parseOrdersPayload,
} from './hepsiburada-orders.sync.js';

const credentials = {
  merchantId: randomUUID(),
  username: 'example',
  password: randomUUID(),
  userAgent: 'local-test',
};
const auth =
  'Basic ' +
  Buffer.from(credentials.username + ':' + credentials.password).toString(
    'base64',
  );

interface MockState {
  openPages: Record<number, unknown[]>;
  packagePages: Record<number, unknown[]>;
  shippedPages: Record<number, unknown[]>;
  undeliveredPages: Record<number, unknown[]>;
  deliveredPages: Record<number, unknown[]>;
  cancelledPages: Record<number, unknown[]>;
  details: Record<string, { status?: number; body?: unknown }>;
  forceStatus: number;
}

const state: MockState = {
  openPages: {},
  packagePages: {},
  shippedPages: {},
  undeliveredPages: {},
  deliveredPages: {},
  cancelledPages: {},
  details: {},
  forceStatus: 200,
};

const requests: string[] = [];

const server = createServer((req, res) => {
  requests.push(req.url!);
  if (req.headers.authorization !== auth) {
    res.writeHead(401).end();
    return;
  }
  if (state.forceStatus !== 200) {
    res.writeHead(state.forceStatus).end(credentials.password);
    return;
  }
  const url = new URL(req.url!, 'http://local');
  const path = url.pathname;
  const m = credentials.merchantId;

  if (path === `/orders/merchantid/${m}`) {
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const items = state.openPages[offset] ?? [];
    res.end(JSON.stringify({ items, totalCount: items.length }));
    return;
  }
  if (path.startsWith(`/orders/merchantid/${m}/ordernumber/`)) {
    const orderNo = decodeURIComponent(path.split('/').pop() ?? '');
    const entry = state.details[orderNo];
    if (!entry) {
      res.writeHead(404).end();
      return;
    }
    if (entry.status && entry.status !== 200) {
      res.writeHead(entry.status).end();
      return;
    }
    res.end(JSON.stringify(entry.body));
    return;
  }
  if (path === `/orders/merchantid/${m}/cancelled`) {
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const items = state.cancelledPages[offset] ?? [];
    res.end(JSON.stringify({ items }));
    return;
  }
  if (path === `/packages/merchantid/${m}`) {
    const offset = Number(url.searchParams.get('Offset') ?? '0');
    const items = state.packagePages[offset] ?? [];
    res.end(JSON.stringify(items));
    return;
  }
  for (const stage of ['shipped', 'undelivered', 'delivered'] as const) {
    if (path === `/packages/merchantid/${m}/${stage}`) {
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const map =
        stage === 'shipped'
          ? state.shippedPages
          : stage === 'undelivered'
            ? state.undeliveredPages
            : state.deliveredPages;
      const items = map[offset] ?? [];
      res.end(JSON.stringify({ items }));
      return;
    }
  }
  res.writeHead(404).end();
});

let adapter: HepsiburadaAdapter;

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('server failed');
  vi.stubEnv('HEPSIBURADA_OMS_BASE', 'http://127.0.0.1:' + addr.port);
  adapter = new HepsiburadaAdapter();
});

afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  requests.length = 0;
  state.openPages = {};
  state.packagePages = {};
  state.shippedPages = {};
  state.undeliveredPages = {};
  state.deliveredPages = {};
  state.cancelledPages = {};
  state.details = {};
  state.forceStatus = 200;
});

const openLine = (over: Record<string, unknown> = {}) => ({
  id: 'L1',
  orderNumber: 'HB-1001',
  orderDate: '2026-12-19T10:00:00Z',
  sku: 'HBSKU1',
  merchantSKU: 'MSKU1',
  name: 'Ürün A',
  quantity: 2,
  unitPrice: { amount: 50, currency: 'TRY' },
  totalPrice: { amount: 100, currency: 'TRY' },
  vatRate: 20,
  status: 'Open',
  packageNumber: null,
  ...over,
});

const pkgItem = (over: Record<string, unknown> = {}) => ({
  lineItemId: 'L1',
  orderNumber: 'HB-2001',
  orderDate: '2026-12-19T11:00:00Z',
  hbSku: 'HBSKU1',
  merchantSku: 'MSKU1',
  productName: 'Ürün B',
  quantity: 1,
  price: { amount: 75, currency: 'TRY' },
  totalPrice: { amount: 75, currency: 'TRY' },
  vatRate: 10,
  ...over,
});

function build(skus: [string, string][] = [['HBSKU1', randomUUID()]]) {
  const orders = { applyChannelPackage: vi.fn().mockResolvedValue('created') };
  const refs = {
    localIdsByExternal: vi.fn().mockResolvedValue(new Map(skus)),
  };
  const job = new HepsiburadaOrdersSync(
    {} as never,
    orders as never,
    refs as never,
    adapter,
  );
  const takeRate = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    companyId: randomUUID(),
    channelAccountId: randomUUID(),
    channel: 'hepsiburada',
    syncJobId: randomUUID(),
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate,
    claim: vi.fn(),
    linkLocal: vi.fn(),
  } as unknown as SyncContext;
  return { job, ctx, orders, refs, takeRate };
}

describe('parseOrdersPayload & formatHbDate', () => {
  it('validates days strictly', () => {
    expect(parseOrdersPayload({ days: 3 })).toEqual({ days: 3 });
    for (const bad of [
      { days: 0 },
      { days: 15 },
      { days: 1.5 },
      { days: '3' },
      {},
      { days: 3, extra: 1 },
      null,
    ]) {
      expect(() => parseOrdersPayload(bad)).toThrow();
    }
  });

  it('formats dates as Turkey time (UTC+3) yyyy-MM-dd HH:mm', () => {
    expect(formatHbDate(new Date('2026-12-18T00:00:00Z'))).toBe(
      '2026-12-18 03:00',
    );
    expect(formatHbDate(new Date('2026-12-18T22:30:00Z'))).toBe(
      '2026-12-19 01:30',
    );
  });
});

describe('HepsiburadaOrdersSync (OMS multi-list pull)', () => {
  it('merges an order split across two open pages, deduplicates lines, and formats UTC+3 dates', async () => {
    state.openPages = {
      0: [
        openLine({ id: 'L1', orderNumber: 'HB-SPLIT', totalPrice: { amount: 40, currency: 'TRY' }, unitPrice: { amount: 40, currency: 'TRY' }, quantity: 1 }),
        openLine({ id: 'L1', orderNumber: 'HB-SPLIT', totalPrice: { amount: 40, currency: 'TRY' }, unitPrice: { amount: 40, currency: 'TRY' }, quantity: 1 }),
      ],
      2: [
        openLine({
          id: 'L2',
          orderNumber: 'HB-SPLIT',
          sku: 'HBSKU2',
          merchantSku: 'MSKU2',
          quantity: 1,
          unitPrice: { amount: 60, currency: 'TRY' },
          totalPrice: { amount: 60, currency: 'TRY' },
          vatRate: null,
        }),
      ],
    };
    const { job, ctx, orders, takeRate } = build([['HBSKU1', randomUUID()]]);
    job.openLimit = 2;

    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg).toMatchObject({
      channel: 'hepsiburada',
      externalOrderNo: 'HB-SPLIT',
      status: 'created',
      subtotal: '100.00',
      total: '100.00',
      cargo: undefined,
    });
    expect(pkg.customer).toBeUndefined();
    expect(pkg.lines).toHaveLength(2);
    expect(pkg.lines[0].vatRate).toBe('20');
    expect(pkg.lines[1].vatRate).toBeNull();
    expect(ctx.stats.linesUnmatched).toBe(1);

    // Date format UTC+3 sent on list endpoints; packages uses capital Offset; stopped after < limit
    const openReqs = requests.filter((u) =>
      u.startsWith(`/orders/merchantid/${credentials.merchantId}?`),
    );
    expect(openReqs).toHaveLength(2);
    expect(openReqs[0]).toContain('begindate=2026-12-17%2003%3A00');
    expect(openReqs[0]).toContain('enddate=2026-12-20%2003%3A00');
    expect(openReqs[1]).toContain('offset=2&limit=2');

    const pkgReqs = requests.filter((u) =>
      u.startsWith(`/packages/merchantid/${credentials.merchantId}?`),
    );
    expect(pkgReqs).toHaveLength(1);
    expect(pkgReqs[0]).toContain('Offset=0&limit=10');

    // Detail endpoint was NOT called because order was only in open list
    expect(requests.some((u) => u.includes('/ordernumber/'))).toBe(false);
    expect(takeRate).toHaveBeenCalledTimes(requests.length);
  });

  it('imports a single-package order as picking with cargo barcode and provider', async () => {
    state.packagePages = {
      0: [
        {
          packageNumber: 'PKG-1',
          barcode: 'HB-BC-999',
          cargoCompany: 'HepsiJet',
          status: 'Packaged',
          orderDate: '2026-12-19T11:00:00Z',
          items: [pkgItem({ orderNumber: 'HB-PKG1' })],
        },
      ],
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg).toMatchObject({
      externalOrderNo: 'HB-PKG1',
      status: 'picking',
      total: '75.00',
      cargo: {
        provider: 'HepsiJet',
        trackingNo: 'HB-BC-999',
        trackingUrl: null,
      },
    });
    expect(requests.some((u) => u.includes('/ordernumber/'))).toBe(false);
  });

  it('advances a package in both shipped and delivered lists to delivered, keeping cargo undefined if barcode unknown', async () => {
    state.shippedPages = {
      0: [{ PackageNumber: 'PKG-S1', OrderNumber: 'HB-DEL1' }],
    };
    state.deliveredPages = {
      0: [{ packageNumber: 'PKG-S1', orderNumbers: ['HB-DEL1'] }],
    };
    state.details['HB-DEL1'] = {
      body: {
        orderNumber: 'HB-DEL1',
        orderDate: '2026-12-18T09:00:00Z',
        items: [
          {
            id: 'LD1',
            sku: 'HBSKU1',
            merchantSKU: 'MSKU1',
            name: 'Ürün D',
            quantity: 1,
            unitPrice: { amount: 120, currency: 'TRY' },
            totalPrice: { amount: 120, currency: 'TRY' },
            vatRate: 20,
            status: 'Delivered',
            packageNumber: 'PKG-S1',
          },
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg.externalOrderNo).toBe('HB-DEL1');
    expect(pkg.status).toBe('delivered');
    expect(pkg.cargo).toBeUndefined();
  });

  it('uses the least advanced stage when an order has multiple packages and leaves cargo undefined', async () => {
    state.packagePages = {
      0: [
        {
          packageNumber: 'PKG-A',
          barcode: 'BC-A',
          cargoCompany: 'Aras',
          status: 'Packaged',
          orderDate: '2026-12-18T10:00:00Z',
          items: [pkgItem({ lineItemId: 'LA', orderNumber: 'HB-MULTI' })],
        },
        {
          packageNumber: 'PKG-B',
          barcode: 'BC-B',
          cargoCompany: 'Aras',
          status: 'Packaged',
          orderDate: '2026-12-18T10:00:00Z',
          items: [pkgItem({ lineItemId: 'LB', orderNumber: 'HB-MULTI' })],
        },
      ],
    };
    state.shippedPages = {
      0: [{ PackageNumber: 'PKG-A', OrderNumber: 'HB-MULTI' }],
    };
    state.deliveredPages = {
      0: [{ PackageNumber: 'PKG-B', OrderNumber: 'HB-MULTI' }],
    };
    state.details['HB-MULTI'] = {
      body: {
        orderNumber: 'HB-MULTI',
        orderDate: '2026-12-18T10:00:00Z',
        items: [
          openLine({ id: 'LA', orderNumber: 'HB-MULTI', status: 'InTransit', packageNumber: 'PKG-A' }),
          openLine({ id: 'LB', orderNumber: 'HB-MULTI', status: 'Delivered', packageNumber: 'PKG-B' }),
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg.status).toBe('shipped');
    expect(pkg.cargo).toBeUndefined();
  });

  it('marks a partially packaged order as created with undefined cargo', async () => {
    state.openPages = {
      0: [openLine({ id: 'L-OPEN', orderNumber: 'HB-PARTIAL' })],
    };
    state.packagePages = {
      0: [
        {
          packageNumber: 'PKG-P1',
          barcode: 'BC-P1',
          cargoCompany: 'HepsiJet',
          status: 'Packaged',
          orderDate: '2026-12-19T10:00:00Z',
          items: [pkgItem({ lineItemId: 'L-PKG', orderNumber: 'HB-PARTIAL' })],
        },
      ],
    };
    state.details['HB-PARTIAL'] = {
      body: {
        orderNumber: 'HB-PARTIAL',
        orderDate: '2026-12-19T10:00:00Z',
        items: [
          openLine({ id: 'L-OPEN', orderNumber: 'HB-PARTIAL', status: 'Open', packageNumber: null }),
          openLine({ id: 'L-PKG', orderNumber: 'HB-PARTIAL', status: 'Packaged', packageNumber: 'PKG-P1' }),
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg.status).toBe('created');
    expect(pkg.cargo).toBeUndefined();
    expect(pkg.lines).toHaveLength(2);
  });

  it('imports a fully cancelled order only when every detail line starts with cancel', async () => {
    state.cancelledPages = {
      0: [{ orderNumber: 'HB-CANC-FULL' }, { orderNumber: 'HB-CANC-MIXED' }],
    };
    state.details['HB-CANC-FULL'] = {
      body: {
        orderNumber: 'HB-CANC-FULL',
        orderDate: '2026-12-19T08:00:00Z',
        items: [
          openLine({ id: 'C1', orderNumber: 'HB-CANC-FULL', status: 'CancelledByMerchant' }),
          openLine({ id: 'C2', orderNumber: 'HB-CANC-FULL', status: 'Canceled' }),
        ],
      },
    };
    state.details['HB-CANC-MIXED'] = {
      body: {
        orderNumber: 'HB-CANC-MIXED',
        orderDate: '2026-12-19T08:00:00Z',
        items: [
          openLine({ id: 'M1', orderNumber: 'HB-CANC-MIXED', status: 'CancelledByMerchant' }),
          openLine({ id: 'M2', orderNumber: 'HB-CANC-MIXED', status: 'WeirdState' }),
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg.externalOrderNo).toBe('HB-CANC-FULL');
    expect(pkg.status).toBe('cancelled');
    expect(pkg.lines).toHaveLength(2);
    expect(ctx.stats.statusUnknown).toBe(1);
    expect(ctx.stats.skipped).toBe(1);
  });

  it('strips cancelled lines on a partially cancelled active order', async () => {
    state.openPages = {
      0: [openLine({ id: 'A1', orderNumber: 'HB-PCANC', totalPrice: { amount: 80, currency: 'TRY' }, unitPrice: { amount: 80, currency: 'TRY' }, quantity: 1 })],
    };
    state.cancelledPages = {
      0: [{ orderNumber: 'HB-PCANC' }],
    };
    state.details['HB-PCANC'] = {
      body: {
        orderNumber: 'HB-PCANC',
        orderDate: '2026-12-19T08:00:00Z',
        items: [
          openLine({ id: 'A1', orderNumber: 'HB-PCANC', status: 'Open', quantity: 1, unitPrice: { amount: 80, currency: 'TRY' }, totalPrice: { amount: 80, currency: 'TRY' } }),
          openLine({ id: 'A2', orderNumber: 'HB-PCANC', status: 'CancelledByCustomer', quantity: 1, unitPrice: { amount: 50, currency: 'TRY' }, totalPrice: { amount: 50, currency: 'TRY' } }),
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    const pkg = orders.applyChannelPackage.mock.calls[0][0];
    expect(pkg.status).toBe('created');
    expect(pkg.total).toBe('80.00');
    expect(pkg.lines.map((l: { externalLineId: string }) => l.externalLineId)).toEqual(['A1']);
  });

  it('skips and counts an order whose detail endpoint returns 404', async () => {
    state.deliveredPages = {
      0: [{ PackageNumber: 'PKG-404', OrderNumber: 'HB-GONE' }],
    };
    // Not in state.details -> 404
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).not.toHaveBeenCalled();
    expect(ctx.stats.skipped).toBe(1);
  });

  it('skips the entire order when even one line is malformed (open list or detail)', async () => {
    state.openPages = {
      0: [
        openLine({ id: 'OK1', orderNumber: 'HB-CORRUPT-OPEN' }),
        { id: 'BAD1', orderNumber: 'HB-CORRUPT-OPEN', quantity: -1 },
        openLine({ id: 'OK-GOOD', orderNumber: 'HB-GOOD' }),
      ],
    };
    state.shippedPages = {
      0: [{ PackageNumber: 'PKG-CORR', OrderNumber: 'HB-CORRUPT-DETAIL' }],
    };
    state.details['HB-CORRUPT-DETAIL'] = {
      body: {
        orderNumber: 'HB-CORRUPT-DETAIL',
        orderDate: '2026-12-19T10:00:00Z',
        items: [
          openLine({ id: 'D1', orderNumber: 'HB-CORRUPT-DETAIL', status: 'InTransit' }),
          { id: 'D2', orderNumber: 'HB-CORRUPT-DETAIL', quantity: 0 },
        ],
      },
    };
    const { job, ctx, orders } = build();
    await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));

    expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
    expect(orders.applyChannelPackage.mock.calls[0][0].externalOrderNo).toBe(
      'HB-GOOD',
    );
    expect(ctx.stats.skipped).toBe(2);
  });

  it('includes cargo in payloadHash so barcode arrival triggers an update', () => {
    const line = {
      externalLineId: 'L1',
      orderNumber: 'HB-1',
      orderedAt: new Date('2026-12-19T10:00:00Z'),
      hbSku: 'HB1',
      merchantSku: 'M1',
      name: 'N',
      quantity: 1,
      unitPrice: '10.00',
      lineTotal: '10.00',
      currency: 'TRY',
      vatRate: null,
      status: 'Packaged',
      packageNumber: 'P1',
    };
    const h1 = orderHash([line], 'picking', undefined);
    const h2 = orderHash([line], 'picking', {
      provider: 'HepsiJet',
      trackingNo: 'BC1',
      trackingUrl: null,
    });
    expect(h1).not.toBe(h2);
  });

  it('fails with CHANNEL_PAGE_LIMIT when pagination exceeds maxPages', async () => {
    state.openPages = {
      0: [openLine({ id: 'L0', orderNumber: 'HB-P0' })],
      1: [openLine({ id: 'L1', orderNumber: 'HB-P1' })],
    };
    const { job, ctx } = build();
    job.openLimit = 1;
    job.maxPages = 2;
    await expect(
      job.run(ctx, 3, new Date('2026-12-20T00:00:00Z')),
    ).rejects.toMatchObject({ code: 'CHANNEL_PAGE_LIMIT', kind: 'permanent' });
  });

  it('refuses another channel and disabled live calls', async () => {
    const { job, ctx } = build();
    await expect(
      job.run({ ...ctx, channel: 'trendyol' } as SyncContext, 3),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
    await expect(
      job.run({ ...ctx, liveCallsAllowed: false } as SyncContext, 3),
    ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
  });
});
