import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  AmazonOrdersSync,
  orderStatus,
  parseOrdersPayload,
} from './amazon-orders.sync.js';

const credentials = {
  lwaClientId: 'client-' + randomUUID(),
  lwaClientSecret: 'secret-' + randomUUID(),
  refreshToken: 'Atzr|' + randomUUID(),
  sellerId: 'A1B2C3D4E5F6',
  marketplaceId: 'A33AVAQ2FFQ1',
};
const O1 = '123-1234567-1234567';
const O2 = '123-7654321-7654321';
const O3 = '123-1111111-2222222';
let orders: unknown[] = [];
let items: Record<string, unknown[]> = {};
const urls: string[] = [];
const server = createServer((req, res) => {
  if (req.url === '/auth/o2/token')
    return void res.end(
      JSON.stringify({ access_token: 'Atza|t', expires_in: 3600 }),
    );
  urls.push(req.url!);
  if (req.headers['x-amz-access-token'] !== 'Atza|t')
    return void res.writeHead(401).end();
  const m = /\/orders\/v0\/orders\/([\d-]+)\/orderItems/.exec(req.url!);
  if (m)
    return void res.end(
      JSON.stringify({ payload: { OrderItems: items[m[1]] ?? [] } }),
    );
  const next = new URL(req.url!, 'http://local').searchParams.get('NextToken');
  res.end(
    JSON.stringify({
      payload: {
        Orders: next ? [] : orders,
        NextToken: next ? undefined : 'n1',
      },
    }),
  );
});
let adapter: AmazonOrderAdapterType;
type AmazonOrderAdapterType = AmazonAdapter;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  vi.stubEnv('AMAZON_SPAPI_BASE', 'http://127.0.0.1:' + a.port);
  vi.stubEnv('AMAZON_LWA_BASE', 'http://127.0.0.1:' + a.port);
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});
const item = (over: Record<string, unknown> = {}) => ({
  OrderItemId: 'I1',
  SellerSKU: 'SKU-A',
  Title: 'Ürün A',
  QuantityOrdered: 2,
  ItemPrice: { CurrencyCode: 'TRY', Amount: '100.00' },
  ...over,
});
const order = (id: string, status = 'Unshipped') => ({
  AmazonOrderId: id,
  PurchaseDate: '2026-12-19T10:00:00Z',
  OrderStatus: status,
  OrderTotal: { CurrencyCode: 'TRY', Amount: '100.00' },
  BuyerInfo: { BuyerEmail: 'pii@example.com' },
});
beforeEach(() => {
  adapter = new AmazonAdapter();
  urls.length = 0;
  orders = [
    order(O1),
    { AmazonOrderId: 'bad' },
    order(O2, 'Pending'),
    order(O3, 'Shipped'),
  ];
  items = {
    [O1]: [item()],
    [O3]: [item({ SellerSKU: 'OTHER' })],
    [O2]: [item()],
  };
});

it('validates the days payload and maps statuses', () => {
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
  expect(orderStatus('Unshipped')).toBe('created');
  expect(orderStatus('Shipped')).toBe('shipped');
  expect(orderStatus('Canceled')).toBe('cancelled');
  expect(orderStatus('Pending')).toBeNull();
  expect(orderStatus('Whatever')).toBeNull();
});

it('reads orders without asking for buyer data and splits order total from lines', async () => {
  const page = await adapter.listOrders(credentials, {
    createdAfter: new Date('2026-12-18T00:00:00Z'),
  });
  expect(page.count).toBe(4);
  expect(page.orders.map((o) => o.amazonOrderId)).toEqual([O1, O2, O3]);
  expect(page.nextToken).toBe('n1');
  expect(urls[0]).toContain('MarketplaceIds=' + credentials.marketplaceId);
  expect(urls[0]).not.toMatch(/buyer|address|RestrictedData/i);
  const lines = await adapter.orderItems(credentials, O1);
  expect(lines).toEqual([
    {
      externalLineId: 'I1',
      sku: 'SKU-A',
      name: 'Ürün A',
      quantity: 2,
      unitPrice: '50.00',
      lineTotal: '100.00',
    },
  ]);
});

it('returns null for unusable lines and rejects a bad order id', async () => {
  items[O1] = [item({ QuantityOrdered: 0 })];
  expect(await adapter.orderItems(credentials, O1)).toBeNull();
  await expect(adapter.orderItems(credentials, '../x')).rejects.toMatchObject({
    code: 'SYNC_INVALID_PAYLOAD',
  });
});

function build() {
  const orderSvc = {
    applyChannelPackage: vi.fn().mockResolvedValue('created'),
  };
  const refs = {
    localIdsByExternal: vi
      .fn()
      .mockResolvedValue(new Map([['SKU-A', randomUUID()]])),
  };
  const job = new AmazonOrdersSync(
    {} as never,
    orderSvc as never,
    refs as never,
    adapter,
  );
  const ctx = {
    companyId: randomUUID(),
    channelAccountId: randomUUID(),
    channel: 'amazon',
    syncJobId: randomUUID(),
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
    claim: vi.fn(),
    linkLocal: vi.fn(),
  } as unknown as SyncContext;
  return { job, ctx, orderSvc };
}

it('imports mapped orders without any customer data and skips the rest', async () => {
  const { job, ctx, orderSvc } = build();
  await job.run(ctx, 3, new Date('2026-12-20T00:00:00Z'));
  expect(orderSvc.applyChannelPackage).toHaveBeenCalledTimes(2); // Unshipped + Shipped
  const first = orderSvc.applyChannelPackage.mock.calls[0][0];
  expect(first).toMatchObject({
    channel: 'amazon',
    externalOrderNo: O1,
    status: 'created',
    total: '100.00',
    currency: 'TRY',
  });
  expect(first.customer).toBeUndefined();
  expect(JSON.stringify(first)).not.toContain('pii@example.com');
  expect(first.lines[0]).toMatchObject({
    barcode: 'SKU-A',
    quantity: 2,
    unitPrice: '50.00',
  });
  expect(ctx.stats.statusUnknown).toBe(1); // Pending
  expect(ctx.stats.skipped).toBe(2); // bad row + Pending
  expect(ctx.stats.linesUnmatched).toBe(1); // OTHER
});

it('skips an order whose lines are unusable', async () => {
  items[O1] = [item({ ItemPrice: undefined })];
  const { job, ctx, orderSvc } = build();
  await job.run(ctx, 3);
  expect(orderSvc.applyChannelPackage).toHaveBeenCalledTimes(1);
});

it('refuses another channel and disabled live calls', async () => {
  const { job, ctx } = build();
  await expect(
    job.run({ ...ctx, channel: 'n11' } as SyncContext, 3),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
  await expect(
    job.run({ ...ctx, liveCallsAllowed: false } as SyncContext, 3),
  ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
});
