import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  AmazonStockPriceSync,
  parseActorPayload,
  parsePushPayload,
} from './amazon-stock-price.sync.js';

const credentials = {
  lwaClientId: 'client-' + randomUUID(),
  lwaClientSecret: 'secret-' + randomUUID(),
  refreshToken: 'Atzr|' + randomUUID(),
  sellerId: 'A1B2C3D4E5F6',
  marketplaceId: 'A33AVAJ2PDY3EV',
};
const patches: { url: string; body: unknown }[] = [];
let patchStatus = 'ACCEPTED';
let unknown = new Set<string>();
const server = createServer((req, res) => {
  if (req.url === '/auth/o2/token')
    return void res.end(
      JSON.stringify({ access_token: 'Atza|t', expires_in: 3600 }),
    );
  if (req.headers['x-amz-access-token'] !== 'Atza|t')
    return void res.writeHead(401).end();
  const m = /\/items\/[A-Z0-9]+\/([^?]+)/.exec(req.url!);
  const sku = m ? decodeURIComponent(m[1]) : '';
  if (req.method === 'GET' && m) {
    if (unknown.has(sku)) return void res.writeHead(404).end('{}');
    if (req.url!.includes('includedData=summaries'))
      return void res.end(
        JSON.stringify({ summaries: [{ productType: 'LUGGAGE' }] }),
      );
  }
  if (req.method === 'PATCH') {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      patches.push({ url: req.url!, body: JSON.parse(raw) });
      res.writeHead(patchStatus === 'ACCEPTED' ? 200 : 400);
      res.end(JSON.stringify({ status: patchStatus }));
    });
    return;
  }
  const token = new URL(req.url!, 'http://local').searchParams.get('pageToken');
  res.end(
    JSON.stringify({
      items: token
        ? []
        : [
            {
              sku: 'SKU-A',
              offers: [{ price: { amount: '19.90' } }],
              fulfillmentAvailability: [{ quantity: 7 }],
            },
            { sku: 'OTHER' },
          ],
      pagination: token ? {} : { nextToken: 't1' },
    }),
  );
});
let adapter: AmazonAdapter;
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
beforeEach(() => {
  adapter = new AmazonAdapter();
  patches.length = 0;
  patchStatus = 'ACCEPTED';
  unknown = new Set();
});

const V1 = randomUUID();
const V2 = randomUUID();
const V3 = randomUUID();
const actor = randomUUID();

it('validates payloads strictly', () => {
  expect(parseActorPayload({ actorUserId: actor })).toEqual({
    actorUserId: actor,
  });
  expect(() => parseActorPayload({})).toThrow();
  expect(
    parsePushPayload({ actorUserId: actor, variantIds: [V1] }).variantIds,
  ).toEqual([V1]);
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

it('updates one listing with the product type read from Amazon', async () => {
  const r = await adapter.updateListing(credentials, {
    sku: 'SKU-A',
    quantity: 3,
    price: 10.5,
  });
  expect(r).toBe('ACCEPTED');
  expect(patches[0].url).toContain(
    '/listings/2021-08-01/items/A1B2C3D4E5F6/SKU-A',
  );
  expect(patches[0].body).toMatchObject({
    productType: 'LUGGAGE',
    patches: [
      { op: 'replace', path: '/attributes/purchasable_offer' },
      {
        op: 'replace',
        path: '/attributes/fulfillment_availability',
        value: [{ fulfillment_channel_code: 'DEFAULT', quantity: 3 }],
      },
    ],
  });
});

it('refuses to write prices on a marketplace without a known currency', async () => {
  await expect(
    adapter.updateListing(
      { ...credentials, marketplaceId: 'ATVPDKIKX0DER' },
      { sku: 'SKU-A', quantity: 1, price: 1 },
    ),
  ).rejects.toMatchObject({ code: 'MARKETPLACE_NOT_SUPPORTED' });
  expect(patches).toHaveLength(0);
});

it('reports INVALID, unknown SKUs and bad input', async () => {
  patchStatus = 'INVALID';
  expect(
    await adapter.updateListing(credentials, {
      sku: 'SKU-A',
      quantity: 1,
      price: 1,
    }),
  ).toBe('INVALID');
  unknown.add('GONE');
  expect(
    await adapter.updateListing(credentials, {
      sku: 'GONE',
      quantity: 1,
      price: 1,
    }),
  ).toBe('SKIPPED_UNKNOWN');
  await expect(
    adapter.updateListing(credentials, { sku: 'A', quantity: -1, price: 1 }),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
  await expect(
    adapter.updateListing(credentials, { sku: 'A', quantity: 1, price: 0 }),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
});

function build(o: {
  stock: Map<string, number> | null;
  skus: Map<string, string>;
  prices: Map<string, string>;
}) {
  const inventory = {
    publishableTotals: vi.fn().mockResolvedValue(o.stock),
    openingFromChannel: vi.fn(),
  };
  const products = {
    channelPrices: vi.fn().mockResolvedValue(o.prices),
    setPriceFromChannel: vi.fn(),
  };
  const refs = {
    externalIdsByLocal: vi.fn().mockResolvedValue(o.skus),
    localIdsByExternal: vi.fn(),
  };
  const job = new AmazonStockPriceSync(
    {} as never,
    products as never,
    inventory as never,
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
  } as unknown as SyncContext;
  return { job, ctx, products, inventory, refs };
}

it('push sends only linked variants with price and stock and counts outcomes', async () => {
  const { job, ctx } = build({
    stock: new Map([
      [V1, 4],
      [V2, 9],
    ]),
    skus: new Map([
      [V1, 'SKU-A'],
      [V2, 'SKU-B'],
    ]),
    prices: new Map([[V1, '12.50']]),
  });
  await job.push(ctx, [V1, V2, V3]);
  expect(patches).toHaveLength(1);
  expect(ctx.stats.pushSent).toBe(1);
  expect(ctx.stats.pushSucceeded).toBe(1);
  expect(ctx.stats.skipped).toBe(2);
});

it('push counts INVALID answers as failed and unknown SKUs as skipped', async () => {
  patchStatus = 'INVALID';
  unknown.add('SKU-B');
  const { job, ctx } = build({
    stock: new Map([
      [V1, 1],
      [V2, 1],
    ]),
    skus: new Map([
      [V1, 'SKU-A'],
      [V2, 'SKU-B'],
    ]),
    prices: new Map([
      [V1, '5.00'],
      [V2, '6.00'],
    ]),
  });
  await job.push(ctx, [V1, V2]);
  expect(ctx.stats.pushFailed).toBe(1);
  expect(ctx.stats.skipped).toBe(1);
});

it('push refuses untracked stock, wrong channel and disabled live calls', async () => {
  const a = build({ stock: null, skus: new Map(), prices: new Map() });
  await expect(a.job.push(a.ctx, [V1])).rejects.toMatchObject({
    code: 'STOCK_NOT_TRACKED',
  });
  const b = build({ stock: new Map(), skus: new Map(), prices: new Map() });
  await expect(
    b.job.push({ ...b.ctx, liveCallsAllowed: false } as SyncContext, [V1]),
  ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
  await expect(
    b.job.push({ ...b.ctx, channel: 'n11' } as SyncContext, [V1]),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
});

it('pull applies price and opening stock to linked listings only', async () => {
  const { job, ctx, products, inventory, refs } = build({
    stock: new Map(),
    skus: new Map(),
    prices: new Map(),
  });
  refs.localIdsByExternal.mockResolvedValue(new Map([['SKU-A', V1]]));
  products.setPriceFromChannel.mockResolvedValue('created');
  inventory.openingFromChannel.mockResolvedValue('created');
  await job.pull(ctx, actor);
  expect(products.setPriceFromChannel).toHaveBeenCalledWith(
    ctx.companyId,
    V1,
    'amazon',
    '19.90',
    'TRY',
    actor,
  );
  expect(inventory.openingFromChannel).toHaveBeenCalledTimes(1);
  expect(ctx.stats.skipped).toBeGreaterThanOrEqual(1);
});
