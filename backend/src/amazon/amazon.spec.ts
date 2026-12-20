import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AmazonAdapter } from '../channels/amazon.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import { AmazonSync } from './amazon.sync.js';

const credentials = {
  lwaClientId: 'client-' + randomUUID(),
  lwaClientSecret: 'secret-' + randomUUID(),
  refreshToken: 'Atzr|' + randomUUID(),
  sellerId: 'A1B2C3D4E5F6',
  marketplaceId: 'A33AVAQ2FFQ1',
};
let lwaStatus = 200;
let apiStatus = 200;
let lwaCalls = 0;
let garbled = false;
let items: unknown[] = [];
const seen: string[] = [];
const server = createServer((req, res) => {
  seen.push(req.url!);
  if (req.url === '/auth/o2/token') {
    lwaCalls += 1;
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const p = new URLSearchParams(raw);
      if (
        lwaStatus !== 200 ||
        p.get('grant_type') !== 'refresh_token' ||
        p.get('refresh_token') !== credentials.refreshToken ||
        p.get('client_secret') !== credentials.lwaClientSecret
      )
        return void res
          .writeHead(lwaStatus === 200 ? 400 : lwaStatus)
          .end('{"error":"invalid_grant"}');
      res.end(JSON.stringify({ access_token: 'Atza|token', expires_in: 3600 }));
    });
    return;
  }
  if (req.headers['x-amz-access-token'] !== 'Atza|token')
    return void res.writeHead(401).end();
  if (apiStatus !== 200) return void res.writeHead(apiStatus).end('boom');
  if (garbled) return void res.end('<html>');
  if (req.url!.startsWith('/sellers/v1/marketplaceParticipations'))
    return void res.end('{"payload":[]}');
  const token = new URL(req.url!, 'http://local').searchParams.get('pageToken');
  res.end(
    JSON.stringify({
      items: token ? [] : items,
      pagination: token ? {} : { nextToken: 'next-1' },
    }),
  );
});
let adapter: AmazonAdapter;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  const url = 'http://127.0.0.1:' + a.port;
  vi.stubEnv('AMAZON_SPAPI_BASE', url);
  vi.stubEnv('AMAZON_LWA_BASE', url);
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});
beforeEach(() => {
  adapter = new AmazonAdapter();
  lwaStatus = 200;
  apiStatus = 200;
  lwaCalls = 0;
  garbled = false;
  seen.length = 0;
  items = [
    {
      sku: 'SKU-A',
      summaries: [{ asin: 'B012345678' }],
      offers: [{ price: { amount: '19.90' } }],
      fulfillmentAvailability: [{ quantity: 7 }],
    },
    { sku: 'sku-b' },
    { sku: ' bad ' },
    { nosku: 1 },
  ];
});

it('connects through LWA and never reuses wrong credentials', async () => {
  expect(await adapter.testConnection(credentials)).toEqual({ ok: true });
  expect(
    await new AmazonAdapter().testConnection({
      ...credentials,
      refreshToken: 'wrong',
    }),
  ).toEqual({
    ok: false,
    code: 'INVALID_CREDENTIALS',
  });
  expect(
    await adapter.testConnection({ ...credentials, sellerId: 'x' }),
  ).toEqual({
    ok: false,
    code: 'INVALID_CREDENTIALS',
  });
});

it('caches the access token between calls', async () => {
  await adapter.testConnection(credentials);
  await adapter.testConnection(credentials);
  expect(lwaCalls).toBe(1);
});

it.each([
  [503, 'UNAVAILABLE'],
  [403, 'FORBIDDEN'],
] as const)('maps SP-API HTTP %i', async (s, code) => {
  apiStatus = s;
  expect(await adapter.testConnection(credentials)).toEqual({
    ok: false,
    code,
  });
});

it('reads listings, drops bad rows and follows the page token', async () => {
  const page = await adapter.listings(credentials, { pageSize: 20 });
  expect(page.count).toBe(4);
  expect(page.nextToken).toBe('next-1');
  expect(page.items).toEqual([
    { sku: 'SKU-A', asin: 'B012345678', price: '19.90', stock: 7 },
    { sku: 'sku-b', asin: null },
  ]);
  const seen2 = seen.find((u) => u.startsWith('/listings/'))!;
  expect(seen2).toContain('/listings/2021-08-01/items/' + credentials.sellerId);
  expect(seen2).toContain('marketplaceIds=' + credentials.marketplaceId);
  const last = await adapter.listings(credentials, {
    pageSize: 20,
    pageToken: 'next-1',
  });
  expect(last.nextToken).toBeNull();
});

it('rejects a malformed listing response', async () => {
  garbled = true;
  await expect(
    adapter.listings(credentials, { pageSize: 20 }),
  ).rejects.toMatchObject({
    code: 'CHANNEL_BAD_RESPONSE',
  });
});

function build(variants: { id: string; sku: string }[]) {
  const products = {
    matchVariantsForChannel: vi.fn().mockResolvedValue(variants),
  };
  const job = new AmazonSync({} as never, products as never, adapter);
  const claim = vi.fn(async () => ({ refId: randomUUID(), localId: null }));
  const linkLocal = vi.fn();
  const ctx = {
    companyId: randomUUID(),
    channel: 'amazon',
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
    claim,
    linkLocal,
  } as unknown as SyncContext;
  return { job, ctx, claim, linkLocal };
}

it('links unique SKU matches and skips the rest across pages', async () => {
  const v = randomUUID();
  const { job, ctx, claim, linkLocal } = build([{ id: v, sku: 'sku-a' }]);
  await job.run(ctx);
  expect(claim).toHaveBeenCalledTimes(2);
  expect(linkLocal).toHaveBeenCalledTimes(1);
  expect(linkLocal.mock.calls[0][1]).toBe(v);
});

it('never links an ambiguous SKU', async () => {
  const { job, ctx, linkLocal } = build([
    { id: randomUUID(), sku: 'SKU-A' },
    { id: randomUUID(), sku: 'sku-a' },
  ]);
  await job.run(ctx);
  expect(linkLocal).not.toHaveBeenCalled();
});

it('refuses another channel and disabled live calls', async () => {
  const { job, ctx } = build([]);
  await expect(
    job.run({ ...ctx, channel: 'n11' } as SyncContext),
  ).rejects.toMatchObject({ code: 'SYNC_INVALID_PAYLOAD' });
  await expect(
    job.run({ ...ctx, liveCallsAllowed: false } as SyncContext),
  ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
});

it('fails when rows exist but none is usable', async () => {
  items = [{ nosku: 1 }];
  const { job, ctx } = build([]);
  await expect(job.run(ctx)).rejects.toMatchObject({
    code: 'CHANNEL_BAD_RESPONSE',
  });
});
