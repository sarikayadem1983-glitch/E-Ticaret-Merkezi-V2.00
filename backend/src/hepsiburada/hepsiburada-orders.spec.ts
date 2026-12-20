import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { HepsiburadaAdapter } from '../channels/hepsiburada.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  HepsiburadaOrdersSync,
  orderStatus,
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
let rows: unknown[] = [];
let status = 200;
const urls: string[] = [];
const server = createServer((req, res) => {
  urls.push(req.url!);
  if (req.headers.authorization !== auth) return void res.writeHead(401).end();
  if (status !== 200)
    return void res.writeHead(status).end(credentials.password);
  const offset = new URL(req.url!, 'http://local').searchParams.get('offset');
  res.end(JSON.stringify({ items: offset === '0' ? rows : [] }));
});
let adapter: HepsiburadaAdapter;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  vi.stubEnv('HEPSIBURADA_OMS_BASE', 'http://127.0.0.1:' + a.port);
  adapter = new HepsiburadaAdapter();
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

const good = (over: Record<string, unknown> = {}) => ({
  orderNumber: 'HB-1001',
  orderDate: '2026-12-19T10:00:00Z',
  items: [
    {
      lineItemId: 'L1',
      sku: 'HBSKU1',
      merchantSku: 'a',
      productName: 'Ürün A',
      quantity: 2,
      price: { amount: 50, currency: 'TRY' },
      totalPrice: { amount: 100 },
      status: 'Open',
    },
  ],
  ...over,
});
beforeEach(() => {
  status = 200;
  urls.length = 0;
  rows = [
    good(),
    { orderNumber: 'bad' },
    good({ orderNumber: 'HB-1002', items: [{ lineItemId: 'x' }] }),
  ];
});

const range = {
  from: new Date('2026-12-18T00:00:00Z'),
  to: new Date('2026-12-20T00:00:00Z'),
  offset: 0,
  limit: 50,
};

it('validates the days payload', () => {
  expect(parseOrdersPayload({ days: 3 })).toEqual({ days: 3 });
  for (const bad of [
    { days: 0 },
    { days: 15 },
    { days: 1.5 },
    { days: '3' },
    {},
    { days: 3, x: 1 },
    null,
  ])
    expect(() => parseOrdersPayload(bad)).toThrow();
});

it('reads usable orders only and sends the date range', async () => {
  const page = await adapter.listOrders(credentials, range);
  expect(page.count).toBe(3);
  expect(page.orders).toHaveLength(1);
  expect(page.orders[0]).toMatchObject({
    orderNumber: 'HB-1001',
    currency: 'TRY',
    lines: [
      {
        externalLineId: 'L1',
        hbSku: 'HBSKU1',
        quantity: 2,
        unitPrice: '50.00',
        lineTotal: '100.00',
        status: 'Open',
      },
    ],
  });
  expect(urls[0]).toContain('/orders/merchantid/' + credentials.merchantId);
  expect(urls[0]).toContain('begindate=2026-12-18T00%3A00%3A00.000Z');
});

it('maps HTTP failures and bad credentials', async () => {
  status = 503;
  await expect(adapter.listOrders(credentials, range)).rejects.toBeTruthy();
  status = 200;
  await expect(
    adapter.listOrders({ ...credentials, password: '' }, range),
  ).rejects.toMatchObject({ code: 'CHANNEL_AUTH_FAILED' });
});

it('maps statuses and refuses mixed or unknown ones', async () => {
  const mk = (...st: string[]) => ({
    ...await0(),
    lines: st.map((status, i) => ({
      ...await0().lines[0],
      externalLineId: 'L' + i,
      status,
    })),
  });
  function await0() {
    return {
      orderNumber: 'o',
      orderedAt: new Date(),
      currency: 'TRY',
      lines: [
        {
          externalLineId: 'L',
          hbSku: 's',
          merchantSku: 'm',
          name: 'n',
          quantity: 1,
          unitPrice: '1.00',
          lineTotal: '1.00',
          status: 'Open',
        },
      ],
    };
  }
  expect(orderStatus(mk('Open'))).toBe('created');
  expect(orderStatus(mk('In Transit', 'InTransit'))).toBe('shipped');
  expect(orderStatus(mk('Canceled'))).toBe('cancelled');
  expect(orderStatus(mk('Open', 'Delivered'))).toBeNull();
  expect(orderStatus(mk('Whatever'))).toBeNull();
});

function build() {
  const orders = { applyChannelPackage: vi.fn().mockResolvedValue('created') };
  const refs = {
    localIdsByExternal: vi
      .fn()
      .mockResolvedValue(new Map([['HBSKU1', randomUUID()]])),
  };
  const job = new HepsiburadaOrdersSync(
    {} as never,
    orders as never,
    refs as never,
    adapter,
  );
  const ctx = {
    companyId: randomUUID(),
    channelAccountId: randomUUID(),
    channel: 'hepsiburada',
    syncJobId: randomUUID(),
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
    claim: vi.fn(),
    linkLocal: vi.fn(),
  } as unknown as SyncContext;
  return { job, ctx, orders, refs };
}

it('imports one local order per Hepsiburada order without customer data', async () => {
  const { job, ctx, orders } = build();
  await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));
  expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
  const pkg = orders.applyChannelPackage.mock.calls[0][0];
  expect(pkg).toMatchObject({
    channel: 'hepsiburada',
    externalOrderNo: 'HB-1001',
    status: 'created',
    total: '100.00',
    subtotal: '100.00',
    discountTotal: '0.00',
  });
  expect(pkg.customer).toBeUndefined();
  expect(pkg.lines[0]).toMatchObject({
    barcode: 'HBSKU1',
    sku: 'a',
    quantity: 2,
  });
  expect(ctx.stats.skipped).toBe(2);
  expect(ctx.stats.linesUnmatched ?? 0).toBe(0);
});

it('skips unknown statuses and counts unmatched lines', async () => {
  rows = [
    good({ items: [{ ...good().items[0], status: 'Weird' }] }),
    good({
      orderNumber: 'HB-2',
      items: [{ ...good().items[0], sku: 'OTHER' }],
    }),
  ];
  const { job, ctx, orders } = build();
  await job.run(ctx, 3);
  expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
  expect(ctx.stats.statusUnknown).toBe(1);
  expect(ctx.stats.linesUnmatched).toBe(1);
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
