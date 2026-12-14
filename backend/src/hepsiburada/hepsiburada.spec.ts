import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { HepsiburadaAdapter } from '../channels/hepsiburada.adapter.js';
import { HepsiburadaSync } from './hepsiburada.sync.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import type { ProductsService } from '../catalog/products.service.js';
import type { SyncService } from '../sync/sync.service.js';

const credentials = {
  merchantId: randomUUID(),
  username: 'example',
  password: randomUUID(),
  userAgent: 'local-test',
};
let status = 200;
let garbled = false;
let adapter: HepsiburadaAdapter;
const paths: string[] = [];
const server = createServer((req, res) => {
  paths.push(req.url!);
  const auth =
    'Basic ' +
    Buffer.from(credentials.username + ':' + credentials.password).toString(
      'base64',
    );
  if (
    req.headers.authorization !== auth ||
    req.headers['user-agent'] !== credentials.userAgent
  ) {
    res.writeHead(401).end();
    return;
  }
  if (status !== 200) {
    res.writeHead(status).end(credentials.password);
    return;
  }
  const catalog = req.url!.startsWith('/product/');
  const row = {
    merchantSku: 'sku',
    [catalog ? 'hbSku' : 'hepsiburadaSku']: 'HB1',
  };
  const query = new URL(req.url!, 'http://local').searchParams;
  const first = (query.get('offset') ?? query.get('page')) === '0';
  if (garbled) return void res.end('<html>');
  res.end(JSON.stringify(first ? [row, row, { merchantSku: 'x' }] : []));
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error();
  const url = 'http://127.0.0.1:' + address.port;
  vi.stubEnv('HEPSIBURADA_API_BASE', url);
  vi.stubEnv('HEPSIBURADA_CATALOG_BASE', url);
  adapter = new HepsiburadaAdapter();
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
});
it('checks Basic credentials without exposing them', async () => {
  expect(await adapter.testConnection(credentials)).toEqual({ ok: true });
  expect(
    await adapter.testConnection({ ...credentials, password: 'wrong' }),
  ).toEqual({ ok: false, code: 'INVALID_CREDENTIALS' });
});
it.each([
  [503, 'UNAVAILABLE'],
  [403, 'FORBIDDEN'],
] as const)('maps HTTP %i', async (s, code) => {
  status = s;
  try {
    expect(await adapter.testConnection(credentials)).toEqual({
      ok: false,
      code,
    });
  } finally {
    status = 200;
  }
});
it('links a listing once across duplicate rows, retries and catalog matching', async () => {
  const products = {
    matchVariantsForChannel: vi
      .fn()
      .mockResolvedValue([{ sku: 'SKU', id: 'v' }]),
  };
  const job = new HepsiburadaSync(
    {} as SyncService,
    products as unknown as ProductsService,
    adapter,
  );
  const linkLocal = vi.fn();
  const claim = vi
    .fn()
    .mockResolvedValueOnce({ refId: 'r', localId: null })
    .mockResolvedValue({ refId: 'r', localId: 'v' });
  const takeRate = vi.fn();
  const ctx = {
    credentials,
    channel: 'hepsiburada',
    companyId: 'c',
    liveCallsAllowed: true,
    stats: emptyStats(),
    takeRate,
    claim,
    linkLocal,
  } as unknown as SyncContext;
  await expect(
    job.run({ ...ctx, liveCallsAllowed: false }, 'listings'),
  ).rejects.toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
  expect(takeRate).not.toHaveBeenCalled();
  for (const source of ['listings', 'listings', 'catalog'] as const)
    await job.run(ctx, source);
  const listings = '/listings/merchantid/' + credentials.merchantId;
  const catalog =
    '/product/api/products/all-products-of-merchant/' + credentials.merchantId;
  // The server caps at 3 rows: the next offset follows what was received.
  expect(paths.slice(-4)).toEqual([
    listings + '?offset=0&limit=100',
    listings + '?offset=3&limit=100',
    catalog + '?page=0&size=100',
    catalog + '?page=1&size=100',
  ]);
  // One row without a Hepsiburada SKU per run is skipped, not fatal.
  expect(ctx.stats.skipped).toBe(3);
  expect(claim).toHaveBeenCalledTimes(3);
  expect(claim).toHaveBeenCalledWith(
    expect.objectContaining({ externalId: 'HB1' }),
  );
  expect(linkLocal).toHaveBeenCalledExactlyOnceWith('r', 'v');
});
it('reports an unreadable body as a bad response', async () => {
  garbled = true;
  try {
    await expect(
      adapter.page(credentials, 'listings', { page: 0, offset: 0, size: 1 }),
    ).rejects.toMatchObject({ code: 'CHANNEL_BAD_RESPONSE' });
  } finally {
    garbled = false;
  }
});
it('rejects insecure remote bases', () => {
  vi.stubEnv('HEPSIBURADA_API_BASE', 'http://example.org');
  expect(() => new HepsiburadaAdapter()).toThrow();
});
it('fails when rows arrive but none is usable', async () => {
  const page = vi
    .fn()
    .mockResolvedValueOnce({ items: [], count: 2 })
    .mockResolvedValue({ items: [], count: 0 });
  const job = new HepsiburadaSync(
    {} as SyncService,
    {} as ProductsService,
    { page } as unknown as HepsiburadaAdapter,
  );
  await expect(
    job.run(
      {
        channel: 'hepsiburada',
        liveCallsAllowed: true,
        stats: emptyStats(),
        takeRate: vi.fn(),
      } as unknown as SyncContext,
      'catalog',
    ),
  ).rejects.toMatchObject({ code: 'CHANNEL_BAD_RESPONSE' });
});
