import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { HepsiburadaAdapter } from '../channels/hepsiburada.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  HepsiburadaStockPriceSync,
  parseActorPayload,
  parsePushPayload,
} from './hepsiburada-stock-price.sync.js';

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
let adapter: HepsiburadaAdapter;
let uploaded: unknown = null;
let uploadStatus = 200;
const server = createServer((req, res) => {
  if (req.headers.authorization !== auth) return void res.writeHead(401).end();
  if (req.method === 'POST' && req.url!.endsWith('/inventory-uploads')) {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (uploadStatus !== 200) return void res.writeHead(uploadStatus).end();
      uploaded = JSON.parse(raw);
      res.end(JSON.stringify({ id: 'up-1' }));
    });
    return;
  }
  if (req.url!.includes('/inventory-uploads/id/up-1'))
    return void res.end(
      JSON.stringify({
        status: 'Done',
        listings: [
          { hepsiburadaSku: 'HB1', status: 'Done' },
          { hepsiburadaSku: 'HB2', status: 'Failed' },
        ],
      }),
    );
  if (new URL(req.url!, 'http://local').searchParams.get('offset') !== '0')
    return void res.end('[]');
  res.end(
    JSON.stringify([
      {
        hepsiburadaSku: 'HB1',
        merchantSku: 'a',
        price: 99.9,
        availableStock: 4,
      },
      {
        hepsiburadaSku: 'HB2',
        merchantSku: 'b',
        price: 'x',
        availableStock: -1,
      },
    ]),
  );
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  vi.stubEnv('HEPSIBURADA_API_BASE', 'http://127.0.0.1:' + a.port);
  adapter = new HepsiburadaAdapter();
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  uploaded = null;
  uploadStatus = 200;
});

const V1 = randomUUID();
const V2 = randomUUID();
const V3 = randomUUID();
const actor = randomUUID();

it('validates payloads strictly', () => {
  expect(parseActorPayload({ actorUserId: actor })).toEqual({
    actorUserId: actor,
  });
  expect(() => parseActorPayload({ actorUserId: 'x' })).toThrow();
  expect(() => parseActorPayload({ actorUserId: actor, extra: 1 })).toThrow();
  expect(
    parsePushPayload({ actorUserId: actor, variantIds: [V1] }).variantIds,
  ).toEqual([V1]);
  expect(() =>
    parsePushPayload({ actorUserId: actor, variantIds: [] }),
  ).toThrow();
  expect(() =>
    parsePushPayload({ actorUserId: actor, variantIds: [V1, V1] }),
  ).toThrow();
  expect(() =>
    parsePushPayload({
      actorUserId: actor,
      variantIds: Array.from({ length: 51 }, () => randomUUID()),
    }),
  ).toThrow();
});

it('reads price and stock only when valid', async () => {
  const page = await adapter.page(credentials, 'listings', {
    page: 0,
    offset: 0,
    size: 10,
  });
  expect(page.items[0]).toEqual({
    hbSku: 'HB1',
    merchantSku: 'a',
    price: '99.9',
    stock: 4,
  });
  expect(page.items[1]).toEqual({ hbSku: 'HB2', merchantSku: 'b' });
});

it('writes inventory and reads the per-SKU result', async () => {
  const id = await adapter.updateInventory(credentials, [
    { hepsiburadaSku: 'HB1', availableStock: 3, price: 10.5 },
  ]);
  expect(id).toBe('up-1');
  expect(uploaded).toEqual([
    { hepsiburadaSku: 'HB1', availableStock: 3, price: 10.5 },
  ]);
  const r = await adapter.uploadResult(credentials, id);
  expect(r.completed).toBe(true);
  expect(r.items.get('HB1')).toBe('SUCCESS');
  expect(r.items.get('HB2')).toBe('FAILED');
});

it('maps write failures and rejects bad input without a request', async () => {
  uploadStatus = 403;
  await expect(
    adapter.updateInventory(credentials, [
      { hepsiburadaSku: 'HB1', availableStock: 1, price: 1 },
    ]),
  ).rejects.toMatchObject({ code: 'CHANNEL_FORBIDDEN' });
  await expect(adapter.updateInventory(credentials, [])).rejects.toMatchObject({
    code: 'SYNC_INVALID_PAYLOAD',
  });
  await expect(
    adapter.updateInventory({ ...credentials, password: '' }, [
      { hepsiburadaSku: 'HB1', availableStock: 1, price: 1 },
    ]),
  ).rejects.toMatchObject({ code: 'CHANNEL_AUTH_FAILED' });
});

function build(over: {
  stock: Map<string, number> | null;
  skus: Map<string, string>;
  prices: Map<string, string>;
}) {
  const inventory = {
    publishableTotals: vi.fn().mockResolvedValue(over.stock),
    openingFromChannel: vi.fn(),
  };
  const products = {
    channelPrices: vi.fn().mockResolvedValue(over.prices),
    setPriceFromChannel: vi.fn(),
  };
  const refs = {
    externalIdsByLocal: vi.fn().mockResolvedValue(over.skus),
    localIdsByExternal: vi.fn(),
  };
  const job = new HepsiburadaStockPriceSync(
    {} as never,
    products as never,
    inventory as never,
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
  } as unknown as SyncContext;
  return { job, ctx, inventory, products, refs };
}

it('push sends only linked variants with price and known stock, then records the outcome', async () => {
  {
    const { job, ctx } = build({
      stock: new Map([
        [V1, 5],
        [V2, 7],
      ]),
      skus: new Map([
        [V1, 'HB1'],
        [V2, 'HB2'],
      ]),
      prices: new Map([[V1, '12.50']]),
    });
    job.pollMs = 0;
    await job.push(ctx, [V1, V2, V3]);
    expect(uploaded).toEqual([
      { hepsiburadaSku: 'HB1', availableStock: 5, price: 12.5 },
    ]);
    expect(ctx.stats.pushSent).toBe(1);
    expect(ctx.stats.skipped).toBe(2);
    expect(ctx.stats.pushSucceeded).toBe(1);
    expect(ctx.stats.pushFailed).toBe(0);
  }
});

it('push sends nothing when no variant qualifies', async () => {
  const { job, ctx } = build({
    stock: new Map(),
    skus: new Map(),
    prices: new Map(),
  });
  await job.push(ctx, [V1]);
  expect(uploaded).toBeNull();
  expect(ctx.stats.skipped).toBe(1);
});

it('push refuses an untracked company and a disabled live switch', async () => {
  const a = build({ stock: null, skus: new Map(), prices: new Map() });
  await expect(a.job.push(a.ctx, [V1])).rejects.toMatchObject({
    code: 'STOCK_NOT_TRACKED',
  });
  const b = build({ stock: new Map(), skus: new Map(), prices: new Map() });
  await expect(
    b.job.push({ ...b.ctx, liveCallsAllowed: false }, [V1]),
  ).rejects.toMatchObject({
    code: 'SYNC_LIVE_CALLS_DISABLED',
  });
  await expect(
    b.job.push({ ...b.ctx, channel: 'trendyol' }, [V1]),
  ).rejects.toMatchObject({
    code: 'SYNC_INVALID_PAYLOAD',
  });
});

it('pull applies price and opening stock to linked listings only', async () => {
  const { job, ctx, products, inventory, refs } = build({
    stock: new Map(),
    skus: new Map(),
    prices: new Map(),
  });
  refs.localIdsByExternal.mockResolvedValue(new Map([['HB1', V1]]));
  products.setPriceFromChannel.mockResolvedValue('created');
  inventory.openingFromChannel.mockResolvedValue('created');
  await job.pull(ctx, actor);
  expect(products.setPriceFromChannel).toHaveBeenCalledWith(
    ctx.companyId,
    V1,
    'hepsiburada',
    '99.9',
    'TRY',
    actor,
  );
  expect(inventory.openingFromChannel).toHaveBeenCalledTimes(1);
  expect(ctx.stats.pricesSet).toBe(1);
  expect(ctx.stats.stockSeeded).toBe(1);
  expect(ctx.stats.skipped).toBeGreaterThanOrEqual(1);
});
