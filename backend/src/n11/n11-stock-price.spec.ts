import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { N11Adapter } from '../channels/n11.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  N11StockPriceSync,
  parseActorPayload,
  parsePushPayload,
} from './n11-stock-price.sync.js';

const credentials = {
  appKey: 'k-' + randomUUID(),
  appSecret: 's-' + randomUUID(),
};
let adapter: N11Adapter;
let sent: unknown = null;
let writeStatus = 200;
const server = createServer((req, res) => {
  if (
    req.headers.appkey !== credentials.appKey ||
    req.headers.appsecret !== credentials.appSecret
  )
    return void res.writeHead(401).end();
  if (
    req.method === 'POST' &&
    req.url === '/ms/product/tasks/price-stock-update'
  ) {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (writeStatus !== 200) return void res.writeHead(writeStatus).end();
      sent = JSON.parse(raw);
      res.end(JSON.stringify({ id: 77 }));
    });
    return;
  }
  if (req.url === '/ms/product/task-details/77')
    return void res.end(
      JSON.stringify({
        status: 'DONE',
        skus: [
          { stockCode: 'SKU-A', status: 'SUCCESS' },
          { stockCode: 'SKU-B', status: 'REJECT' },
        ],
      }),
    );
  const page = new URL(req.url!, 'http://local').searchParams.get('page');
  res.end(
    JSON.stringify({
      content:
        page === '0'
          ? [
              { id: 1, stockCode: 'SKU-A', salePrice: 120.5, quantity: 6 },
              { id: 2, stockCode: 'SKU-B', salePrice: 'x', quantity: -3 },
            ]
          : [],
    }),
  );
});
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
beforeEach(() => {
  sent = null;
  writeStatus = 200;
});

const V1 = randomUUID();
const V2 = randomUUID();
const V3 = randomUUID();
const actor = randomUUID();

it('validates payloads strictly', () => {
  expect(parseActorPayload({ actorUserId: actor })).toEqual({
    actorUserId: actor,
  });
  expect(() => parseActorPayload({ actorUserId: actor, x: 1 })).toThrow();
  expect(
    parsePushPayload({ actorUserId: actor, variantIds: [V1] }).variantIds,
  ).toEqual([V1]);
  expect(() =>
    parsePushPayload({ actorUserId: actor, variantIds: [V1, V1] }),
  ).toThrow();
  expect(() =>
    parsePushPayload({ actorUserId: actor, variantIds: [] }),
  ).toThrow();
});

it('reads price and stock only when valid', async () => {
  const page = await adapter.page(credentials, { page: 0, size: 10 });
  expect(page.items[0]).toEqual({
    n11Id: '1',
    stockCode: 'SKU-A',
    price: '120.5',
    stock: 6,
  });
  expect(page.items[1]).toEqual({ n11Id: '2', stockCode: 'SKU-B' });
});

it('writes stock and price and reads the task result', async () => {
  const id = await adapter.updateStockPrice(credentials, [
    { stockCode: 'SKU-A', quantity: 3, salePrice: 10.5 },
  ]);
  expect(id).toBe('77');
  expect(sent).toEqual({
    payload: {
      skus: [
        {
          stockCode: 'SKU-A',
          quantity: 3,
          salePrice: 10.5,
          currencyType: 'TL',
        },
      ],
    },
  });
  const r = await adapter.taskResult(credentials, id);
  expect(r.completed).toBe(true);
  expect(r.items.get('SKU-A')).toBe('SUCCESS');
  expect(r.items.get('SKU-B')).toBe('FAILED');
});

it('maps write failures and rejects bad input', async () => {
  writeStatus = 403;
  await expect(
    adapter.updateStockPrice(credentials, [
      { stockCode: 'A', quantity: 1, salePrice: 1 },
    ]),
  ).rejects.toMatchObject({ code: 'CHANNEL_FORBIDDEN' });
  await expect(adapter.updateStockPrice(credentials, [])).rejects.toMatchObject(
    { code: 'SYNC_INVALID_PAYLOAD' },
  );
  await expect(
    adapter.updateStockPrice({ ...credentials, appKey: '' }, [
      { stockCode: 'A', quantity: 1, salePrice: 1 },
    ]),
  ).rejects.toMatchObject({ code: 'CHANNEL_AUTH_FAILED' });
});

function build(o: {
  stock: Map<string, number> | null;
  linked: Map<string, string>;
  prices: Map<string, string>;
  skus: Map<string, { sku: string }>;
}) {
  const inventory = {
    publishableTotals: vi.fn().mockResolvedValue(o.stock),
    openingFromChannel: vi.fn(),
  };
  const products = {
    channelPrices: vi.fn().mockResolvedValue(o.prices),
    setPriceFromChannel: vi.fn(),
    profitVariantsByIds: vi.fn().mockResolvedValue(o.skus),
  };
  const refs = {
    externalIdsByLocal: vi.fn().mockResolvedValue(o.linked),
    localIdsByExternal: vi.fn(),
  };
  const job = new N11StockPriceSync(
    {} as never,
    products as never,
    inventory as never,
    refs as never,
    adapter,
  );
  job.pollMs = 0;
  const ctx = {
    companyId: randomUUID(),
    channelAccountId: randomUUID(),
    channel: 'n11',
    syncJobId: randomUUID(),
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
  } as unknown as SyncContext;
  return { job, ctx, products, inventory, refs };
}

it('push sends only linked variants with price and stock, using the local SKU', async () => {
  const { job, ctx } = build({
    stock: new Map([
      [V1, 4],
      [V2, 9],
    ]),
    linked: new Map([
      [V1, '1'],
      [V2, '2'],
    ]),
    prices: new Map([[V1, '12.50']]),
    skus: new Map([
      [V1, { sku: 'SKU-A' }],
      [V2, { sku: 'SKU-B' }],
    ]),
  });
  await job.push(ctx, [V1, V2, V3]);
  expect(sent).toEqual({
    payload: {
      skus: [
        {
          stockCode: 'SKU-A',
          quantity: 4,
          salePrice: 12.5,
          currencyType: 'TL',
        },
      ],
    },
  });
  expect(ctx.stats.pushSent).toBe(1);
  expect(ctx.stats.skipped).toBe(2);
  expect(ctx.stats.pushSucceeded).toBe(1);
});

it('push refuses untracked stock, wrong channel and disabled live calls', async () => {
  const a = build({
    stock: null,
    linked: new Map(),
    prices: new Map(),
    skus: new Map(),
  });
  await expect(a.job.push(a.ctx, [V1])).rejects.toMatchObject({
    code: 'STOCK_NOT_TRACKED',
  });
  const b = build({
    stock: new Map(),
    linked: new Map(),
    prices: new Map(),
    skus: new Map(),
  });
  await expect(
    b.job.push({ ...b.ctx, liveCallsAllowed: false } as SyncContext, [V1]),
  ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
  await expect(
    b.job.push({ ...b.ctx, channel: 'trendyol' } as SyncContext, [V1]),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
  await b.job.push(b.ctx, [V1]);
  expect(sent).toBeNull();
});

it('pull applies price and opening stock to linked items only', async () => {
  const { job, ctx, products, inventory, refs } = build({
    stock: new Map(),
    linked: new Map(),
    prices: new Map(),
    skus: new Map(),
  });
  refs.localIdsByExternal.mockResolvedValue(new Map([['1', V1]]));
  products.setPriceFromChannel.mockResolvedValue('created');
  inventory.openingFromChannel.mockResolvedValue('created');
  await job.pull(ctx, actor);
  expect(products.setPriceFromChannel).toHaveBeenCalledWith(
    ctx.companyId,
    V1,
    'n11',
    '120.5',
    'TRY',
    actor,
  );
  expect(inventory.openingFromChannel).toHaveBeenCalledTimes(1);
  expect(ctx.stats.pricesSet).toBe(1);
  expect(ctx.stats.skipped).toBeGreaterThanOrEqual(1);
});
