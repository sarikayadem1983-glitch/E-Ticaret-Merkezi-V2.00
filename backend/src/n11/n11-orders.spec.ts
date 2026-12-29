import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { N11Adapter } from '../channels/n11.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  N11OrdersSync,
  orderStatus,
  parseOrdersPayload,
} from './n11-orders.sync.js';

const credentials = {
  appKey: 'k-' + randomUUID(),
  appSecret: 's-' + randomUUID(),
};
let rows: unknown[] = [];
let status = 200;
const urls: string[] = [];
const server = createServer((req, res) => {
  urls.push(req.url!);
  if (
    req.headers.appkey !== credentials.appKey ||
    req.headers.appsecret !== credentials.appSecret
  )
    return void res.writeHead(401).end();
  if (status !== 200)
    return void res.writeHead(status).end(credentials.appSecret);
  const page = new URL(req.url!, 'http://local').searchParams.get('page');
  res.end(JSON.stringify({ content: page === '0' ? rows : [] }));
});
let adapter: N11Adapter;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  vi.stubEnv('N11_API_BASE', 'http://127.0.0.1:' + a.port);
  adapter = new N11Adapter();
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});

const line = (over: Record<string, unknown> = {}) => ({
  orderLineId: 415490391,
  productId: 555,
  stockCode: 'SKU-A',
  productName: 'Ürün A',
  quantity: 2,
  price: 50,
  dueAmount: 85,
  sellerInvoiceAmount: 95,
  totalSellerDiscountPrice: 5,
  totalMallDiscountPrice: 10,
  vatRate: 10,
  barcode: null,
  orderItemLineItemStatusName: 'Created',
  ...over,
});
const pkg = (over: Record<string, unknown> = {}) => ({
  id: '9001',
  orderNumber: 'N11-1',
  shipmentPackageStatus: 'Created',
  // Official sample: no order date field, unordered history, stray spaces.
  packageHistories: [
    { createdDate: 1766000500000, status: ' Picking' },
    { createdDate: 1766000000000, status: 'Created' },
  ],
  cargoProviderName: 'MNG Kargo',
  cargoTrackingNumber: '112999455244259',
  cargoSenderNumber: null,
  cargoTrackingLink: '',
  agreedDeliveryDate: 1766300000000,
  customerfullName: 'Gizli Alıcı',
  customerEmail: 'gizli@example.com',
  lines: [line()],
  ...over,
});
beforeEach(() => {
  status = 200;
  urls.length = 0;
  rows = [pkg(), { id: 1 }, pkg({ id: null })];
});
const range = {
  from: new Date('2026-12-18T00:00:00Z'),
  to: new Date('2026-12-20T00:00:00Z'),
  page: 0,
  size: 50,
};

it('validates the days payload', () => {
  expect(parseOrdersPayload({ days: 14 })).toEqual({ days: 14 });
  for (const bad of [
    { days: 0 },
    { days: 15 },
    { days: '3' },
    {},
    { days: 3, x: 1 },
    null,
  ])
    expect(() => parseOrdersPayload(bad)).toThrow();
});

it('reads usable packages only and sends the millisecond range', async () => {
  const page = await adapter.listPackages(credentials, range);
  expect(page.count).toBe(3);
  expect(page.orders).toHaveLength(1);
  expect(page.orders[0]).toMatchObject({
    packageId: '9001',
    orderNumber: 'N11-1',
    lines: [
      {
        externalLineId: '415490391',
        n11Id: '555',
        stockCode: 'SKU-A',
        quantity: 2,
        unitPrice: '50.00',
        lineTotal: '95.00',
        discount: '5.00',
        channelDiscount: '10.00',
      },
    ],
    status: 'Created',
    campaignCode: '112999455244259',
    cargo: { provider: 'MNG Kargo', trackingNumber: null, trackingUrl: null },
  });
  expect(page.orders[0].orderedAt).toEqual(new Date(1766000000000));
  expect(page.orders[0].shipBy).toEqual(new Date(1766300000000));
  expect(Number(page.orders[0].lines[0].vatRate)).toBe(10);
  expect(JSON.stringify(page)).not.toMatch(/Gizli|gizli/);
  expect(urls[0]).toContain('startDate=' + range.from.getTime());
  // By update date, so later status changes of older orders arrive too.
  expect(urls[0]).toContain('orderByField=true');
  expect(urls[0]).toContain('orderByDirection=DESC');
});

it('maps HTTP failures and bad credentials', async () => {
  status = 503;
  await expect(adapter.listPackages(credentials, range)).rejects.toBeTruthy();
  status = 200;
  await expect(
    adapter.listPackages({ ...credentials, appKey: '' }, range),
  ).rejects.toMatchObject({ code: 'CHANNEL_AUTH_FAILED' });
});

it('maps statuses and refuses mixed or unknown ones', () => {
  const base = {
    packageId: 'p',
    orderNumber: 'o',
    orderedAt: new Date(),
    currency: 'TRY',
    status: '',
    cargo: { provider: null, trackingNumber: null, trackingUrl: null },
    campaignCode: null,
    shipBy: null,
  };
  const l = (status: string) => ({
    ...(line() as never as object),
    externalLineId: 'L' + status,
    n11Id: '1',
    stockCode: 's',
    name: 'n',
    quantity: 1,
    unitPrice: '1.00',
    lineTotal: '1.00',
    discount: '0.00',
    channelDiscount: '0.00',
    vatRate: null,
    productBarcode: null,
    status,
  });
  expect(orderStatus({ ...base, lines: [l('Created')] })).toBe('created');
  expect(orderStatus({ ...base, lines: [l('Shipped'), l('shipped')] })).toBe(
    'shipped',
  );
  expect(orderStatus({ ...base, lines: [l('UnSupplied')] })).toBe('unsupplied');
  expect(
    orderStatus({ ...base, lines: [l('Created'), l('Delivered')] }),
  ).toBeNull();
  expect(orderStatus({ ...base, lines: [l('???')] })).toBeNull();
  // The package status wins over the lines; a split (Unpacked) package is closed.
  expect(
    orderStatus({ ...base, status: 'Shipped', lines: [l('Picking')] }),
  ).toBe('shipped');
  expect(
    orderStatus({ ...base, status: 'Unpacked', lines: [l('Picking')] }),
  ).toBe('cancelled');
  expect(
    orderStatus({ ...base, status: 'Weird', lines: [l('Picking')] }),
  ).toBeNull();
});

function build() {
  const orders = { applyChannelPackage: vi.fn().mockResolvedValue('created') };
  const refs = {
    localIdsByExternal: vi
      .fn()
      .mockResolvedValue(new Map([['555', randomUUID()]])),
  };
  const job = new N11OrdersSync(
    {} as never,
    orders as never,
    refs as never,
    adapter,
  );
  const ctx = {
    companyId: randomUUID(),
    channelAccountId: randomUUID(),
    channel: 'n11',
    syncJobId: randomUUID(),
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
    claim: vi.fn(),
    linkLocal: vi.fn(),
  } as unknown as SyncContext;
  return { job, ctx, orders };
}

it('imports one local order per package without customer data', async () => {
  const { job, ctx, orders } = build();
  await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));
  expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
  const p = orders.applyChannelPackage.mock.calls[0][0];
  expect(p).toMatchObject({
    channel: 'n11',
    externalOrderNo: 'N11-1/9001',
    status: 'created',
    subtotal: '100.00',
    discountTotal: '5.00',
    channelDiscountTotal: '10.00',
    total: '95.00',
    cargo: null,
  });
  expect(p.customer).toBeUndefined();
  expect(p.lines[0]).toMatchObject({
    barcode: '555',
    sku: 'SKU-A',
    quantity: 2,
  });
  expect(ctx.stats.skipped).toBe(2);
});

it('skips unknown statuses and counts unmatched lines', async () => {
  rows = [
    pkg({ shipmentPackageStatus: 'Weird' }),
    pkg({ id: 9003, lines: [line({ productId: 999 })] }),
  ];
  const { job, ctx, orders } = build();
  await job.run(ctx, 3);
  expect(orders.applyChannelPackage).toHaveBeenCalledTimes(1);
  expect(ctx.stats.statusUnknown).toBe(1);
  expect(ctx.stats.linesUnmatched).toBe(1);
});

it('passes the tracking number and only a https link', async () => {
  rows = [
    pkg({ cargoSenderNumber: 'T1', cargoTrackingLink: 'https://k.example/T1' }),
    pkg({ id: '9004', cargoSenderNumber: 'T2', cargoTrackingLink: 'javascript:1' }),
  ];
  const { job, ctx, orders } = build();
  await job.run(ctx, 3);
  expect(orders.applyChannelPackage.mock.calls.map((c) => c[0].cargo)).toEqual([
    { provider: 'MNG Kargo', trackingNo: 'T1', trackingUrl: 'https://k.example/T1' },
    { provider: 'MNG Kargo', trackingNo: 'T2', trackingUrl: null },
  ]);
});

it('keeps an order whose unit price was rounded', async () => {
  rows = [
    pkg({
      lines: [line({ quantity: 3, price: 33.33, sellerInvoiceAmount: 100 })],
    }),
  ];
  const { job, ctx, orders } = build();
  await job.run(ctx, 3);
  expect(orders.applyChannelPackage.mock.calls[0][0]).toMatchObject({
    subtotal: '100.00',
    discountTotal: '0.00',
    total: '100.00',
  });
});

it('skips a package whose amounts do not add up or have no date', async () => {
  rows = [
    pkg({ lines: [line({ sellerInvoiceAmount: 101 })] }),
    pkg({ id: '2', lines: [line({ sellerInvoiceAmount: null })] }),
    pkg({ id: '3', packageHistories: [] }),
  ];
  const page = await adapter.listPackages(credentials, range);
  expect(page).toEqual({ orders: [], count: 3 });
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
