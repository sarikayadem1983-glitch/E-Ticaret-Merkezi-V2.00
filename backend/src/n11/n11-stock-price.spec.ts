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
let writeReply: unknown;
let task: unknown;
let taskErrors = 0;
let taskBody: unknown;
let listings: Record<string, unknown>[] = [];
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
      res.end(JSON.stringify(writeReply));
    });
    return;
  }
  if (
    req.method === 'POST' &&
    req.url === '/ms/product/task-details/page-query'
  ) {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      taskBody = JSON.parse(raw);
      if (taskErrors > 0) {
        taskErrors -= 1;
        return void res.writeHead(503).end();
      }
      res.end(JSON.stringify(task));
    });
    return;
  }
  const code = new URL(req.url!, 'http://local').searchParams.get('stockCode');
  if (code)
    return void res.end(
      JSON.stringify({ content: listings.filter((l) => l.q === code) }),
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
  writeReply = { id: 77, type: 'SKU_UPDATE', status: 'IN_QUEUE' };
  taskErrors = 0;
  // Official sample shape: itemCode, SUCCESS / FAIL, PROCESSED.
  task = {
    taskId: 77,
    skus: {
      content: [
        { itemCode: 'SKU-A', status: 'SUCCESS', reasons: ['x'] },
        { itemCode: 'SKU-B', status: 'FAIL', reasons: ['x'] },
        { itemCode: null, status: null },
      ],
    },
    status: 'PROCESSED',
  };
  listings = [
    { q: 'SKU-A', stockCode: 'SKU-A', listPrice: 20, currencyType: 'TL' },
    { q: 'SKU-B', stockCode: 'SKU-B', listPrice: 5, currencyType: 'TL' },
  ];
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
    { stockCode: 'SKU-A', quantity: 3, salePrice: 10.5, listPrice: 12 },
  ]);
  expect(id).toBe('77');
  expect(sent).toEqual({
    payload: {
      integrator: 'ETicaretMerkezi',
      skus: [
        {
          stockCode: 'SKU-A',
          quantity: 3,
          listPrice: 12,
          salePrice: 10.5,
          currencyType: 'TL',
        },
      ],
    },
  });
  const r = await adapter.taskResult(credentials, id);
  expect(taskBody).toEqual({
    taskId: 77,
    pageable: { page: 0, size: 1000 },
  });
  expect(r.state).toBe('DONE');
  expect(r.items.size).toBe(2);
  expect(r.items.get('SKU-A')).toBe('SUCCESS');
  expect(r.items.get('SKU-B')).toBe('FAILED');
});

it('maps write failures and rejects bad input', async () => {
  writeStatus = 403;
  await expect(
    adapter.updateStockPrice(credentials, [
      { stockCode: 'A', quantity: 1, salePrice: 1, listPrice: 1 },
    ]),
  ).rejects.toMatchObject({ code: 'CHANNEL_FORBIDDEN' });
  await expect(adapter.updateStockPrice(credentials, [])).rejects.toMatchObject(
    { code: 'SYNC_INVALID_PAYLOAD' },
  );
  await expect(
    adapter.updateStockPrice({ ...credentials, appKey: '' }, [
      { stockCode: 'A', quantity: 1, salePrice: 1, listPrice: 1 },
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
      integrator: 'ETicaretMerkezi',
      skus: [
        {
          stockCode: 'SKU-A',
          quantity: 4,
          // The current n11 list price is kept.
          listPrice: 20,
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

const two = () =>
  build({
    stock: new Map([
      [V1, 4],
      [V2, 9],
    ]),
    linked: new Map([
      [V1, '1'],
      [V2, '2'],
    ]),
    prices: new Map([
      [V1, '12.50'],
      [V2, '19.99'],
    ]),
    skus: new Map([
      [V1, { sku: 'SKU-A' }],
      [V2, { sku: 'SKU-B' }],
    ]),
  });
const sentSkus = () =>
  (sent as { payload: { skus: Record<string, unknown>[] } }).payload.skus;

it('raises a lower n11 list price to the sale price and counts results', async () => {
  const { job, ctx } = two();
  await job.push(ctx, [V1, V2]);
  expect(sentSkus().map((x) => [x.listPrice, x.salePrice])).toEqual([
    [20, 12.5],
    [19.99, 19.99],
  ]);
  expect(ctx.stats).toMatchObject({ pushSucceeded: 1, pushFailed: 1 });
});

it('never sends an item n11 does not list once in TL', async () => {
  listings = [
    { q: 'SKU-A', stockCode: 'SKU-A', listPrice: 20, currencyType: 'USD' },
    { q: 'SKU-B', stockCode: 'SKU-BX', listPrice: 20, currencyType: 'TL' },
  ];
  const { job, ctx } = two();
  await job.push(ctx, [V1, V2]);
  expect(sent).toBeNull();
  expect(ctx.stats.skipped).toBe(2);
});

it('skips a price far from the current n11 price', async () => {
  listings[0].salePrice = 1250;
  listings[1].salePrice = 21;
  const { job, ctx } = two();
  await job.push(ctx, [V1, V2]);
  expect(sentSkus().map((x) => x.stockCode)).toEqual(['SKU-B']);
  expect(ctx.stats).toMatchObject({ priceGuard: 1, skipped: 1 });
});

it('reports a rejected task and keeps an unfinished one pending', async () => {
  task = { taskId: 77, skus: { content: [] }, status: 'REJECT' };
  const a = two();
  await a.job.push(a.ctx, [V1, V2]);
  expect(a.ctx.stats).toMatchObject({ pushSucceeded: 0, pushFailed: 2 });
  task = { taskId: 77, skus: { content: [] }, status: 'IN_QUEUE' };
  const b = two();
  await b.job.push(b.ctx, [V1, V2]);
  expect(b.ctx.stats.pushPending).toBe(2);
  writeReply = { id: 78, status: 'REJECT', reasons: ['gizli'] };
  const c = two();
  await expect(c.job.push(c.ctx, [V1, V2])).rejects.toMatchObject({
    code: 'CHANNEL_REJECTED',
    kind: 'permanent',
  });
});

it('survives one failed result read after the write', async () => {
  taskErrors = 1;
  const { job, ctx } = two();
  await job.push(ctx, [V1, V2]);
  expect(ctx.stats).toMatchObject({ pushSucceeded: 1, pushFailed: 1 });
});

it('refuses prices n11 would reject before any request', async () => {
  for (const bad of [
    { salePrice: 10, listPrice: 9 },
    { salePrice: 0, listPrice: 1 },
    { salePrice: 1.005, listPrice: 2 },
    { salePrice: 1, listPrice: 1, quantity: -1 },
  ])
    await expect(
      adapter.updateStockPrice(credentials, [
        { stockCode: 'A', quantity: 1, ...bad },
      ]),
    ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
  expect(sent).toBeNull();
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
