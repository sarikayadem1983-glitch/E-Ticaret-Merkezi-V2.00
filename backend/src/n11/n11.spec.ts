import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { N11Adapter } from '../channels/n11.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import { N11Sync } from './n11.sync.js';

const credentials = {
  appKey: 'key-' + randomUUID(),
  appSecret: 'sec-' + randomUUID(),
};
let status = 200;
let garbled = false;
let rows: unknown[] = [];
const queries: string[] = [];
const server = createServer((req, res) => {
  queries.push(req.url!);
  if (
    req.headers.appkey !== credentials.appKey ||
    req.headers.appsecret !== credentials.appSecret
  )
    return void res.writeHead(401).end();
  if (status !== 200)
    return void res.writeHead(status).end(credentials.appSecret);
  if (garbled) return void res.end('<html>');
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
beforeEach(() => {
  status = 200;
  garbled = false;
  queries.length = 0;
  rows = [
    { id: 11, stockCode: 'SKU-A' },
    { id: 12, stockCode: 'sku-b' },
    { id: 11, stockCode: 'SKU-A' },
    { stockCode: 'no-id' },
  ];
});

it('checks credentials without exposing them', async () => {
  expect(await adapter.testConnection(credentials)).toEqual({ ok: true });
  expect(
    await adapter.testConnection({ ...credentials, appSecret: 'wrong' }),
  ).toEqual({
    ok: false,
    code: 'INVALID_CREDENTIALS',
  });
  expect(await adapter.testConnection({ ...credentials, appKey: '' })).toEqual({
    ok: false,
    code: 'INVALID_CREDENTIALS',
  });
});

it.each([
  [503, 'UNAVAILABLE'],
  [403, 'FORBIDDEN'],
] as const)('maps HTTP %i without leaking the secret', async (s, code) => {
  status = s;
  expect(await adapter.testConnection(credentials)).toEqual({
    ok: false,
    code,
  });
});

it('rejects a malformed envelope as a transient bad response', async () => {
  garbled = true;
  await expect(
    adapter.page(credentials, { page: 0, size: 10 }),
  ).rejects.toMatchObject({
    code: 'CHANNEL_BAD_RESPONSE',
  });
});

it('keeps usable rows and counts the rest', async () => {
  const page = await adapter.page(credentials, { page: 0, size: 10 });
  expect(page.count).toBe(4);
  expect(page.items).toEqual([
    { n11Id: '11', stockCode: 'SKU-A' },
    { n11Id: '12', stockCode: 'sku-b' },
    { n11Id: '11', stockCode: 'SKU-A' },
  ]);
  expect(queries[0]).toContain('/ms/product-query?page=0&size=10');
});

function build(variants: { id: string; sku: string }[]) {
  const products = {
    matchVariantsForChannel: vi.fn().mockResolvedValue(variants),
  };
  const job = new N11Sync({} as never, products as never, adapter);
  const claim = vi.fn(async () => ({ refId: randomUUID(), localId: null }));
  const linkLocal = vi.fn();
  const ctx = {
    companyId: randomUUID(),
    channel: 'n11',
    credentials,
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate: async () => undefined,
    claim,
    linkLocal,
  } as unknown as SyncContext;
  return { job, ctx, claim, linkLocal };
}

it('links unique SKU matches once and skips the rest', async () => {
  const v = randomUUID();
  const { job, ctx, claim, linkLocal } = build([{ id: v, sku: 'sku-a' }]);
  await job.run(ctx);
  expect(claim).toHaveBeenCalledTimes(2); // duplicate n11 id claimed once
  expect(linkLocal).toHaveBeenCalledTimes(1);
  expect(linkLocal.mock.calls[0][1]).toBe(v);
  expect(ctx.stats.skipped).toBe(1 + 1); // unusable row + unmatched sku-b
});

it('never links an ambiguous SKU', async () => {
  const { job, ctx, linkLocal } = build([
    { id: randomUUID(), sku: 'SKU-A' },
    { id: randomUUID(), sku: 'sku-a' },
  ]);
  await job.run(ctx);
  expect(linkLocal).not.toHaveBeenCalled();
});

it('refuses wrong channel and disabled live calls', async () => {
  const { job, ctx } = build([]);
  await expect(
    job.run({ ...ctx, channel: 'trendyol' } as SyncContext),
  ).rejects.toMatchObject({
    code: 'SYNC_INVALID_PAYLOAD',
  });
  await expect(
    job.run({ ...ctx, liveCallsAllowed: false } as SyncContext),
  ).rejects.toMatchObject({
    code: 'SYNC_LIVE_CALLS_DISABLED',
  });
});

it('fails when rows exist but none is usable', async () => {
  rows = [{ foo: 1 }];
  const { job, ctx } = build([]);
  await expect(job.run(ctx)).rejects.toMatchObject({
    code: 'CHANNEL_BAD_RESPONSE',
  });
});
