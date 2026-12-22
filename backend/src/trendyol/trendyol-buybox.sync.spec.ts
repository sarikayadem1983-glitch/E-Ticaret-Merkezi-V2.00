import { describe, expect, it, vi } from 'vitest';
import {
  BUYBOX_BATCH_MAX,
  parseBuyboxInfo,
  TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import type { LinkedExternalRef } from '../sync/external-refs.repository.js';
import { SyncError } from '../sync/sync-errors.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  MAX_BUYBOX_VARIANTS,
  parseBuyboxPayload,
  TRENDYOL_BUYBOX_PULL,
  TrendyolBuyboxSync,
} from './trendyol-buybox.sync.js';

const entry = (over: Record<string, unknown> = {}) => ({
  barcode: '8690000000001',
  buyboxOrder: 1,
  buyboxPrice: 199.9,
  hasMultipleSeller: true,
  secondBuyboxPrice: 205.5,
  thirdBuyboxPrice: 210,
  ...over,
});

describe('parseBuyboxInfo', () => {
  it('parses valid entries with optional second and third prices', () => {
    const res = parseBuyboxInfo(
      {
        buyboxInfo: [
          entry(),
          {
            barcode: '8690000000002',
            buyboxOrder: 3,
            buyboxPrice: 149.95,
            hasMultipleSeller: false,
          },
        ],
      },
      ['8690000000001', '8690000000002'],
    );
    expect(res).toEqual({
      invalid: 0,
      items: [
        {
          barcode: '8690000000001',
          buyboxOrder: 1,
          buyboxPrice: '199.90',
          secondPrice: '205.50',
          thirdPrice: '210.00',
          hasMultipleSeller: true,
        },
        {
          barcode: '8690000000002',
          buyboxOrder: 3,
          buyboxPrice: '149.95',
          secondPrice: null,
          thirdPrice: null,
          hasMultipleSeller: false,
        },
      ],
    });
  });

  it('stores missing, zero, negative, fractional, or out-of-range fields as null', () => {
    const res = parseBuyboxInfo(
      {
        buyboxInfo: [
          { barcode: 'B-MISSING' },
          {
            barcode: 'B-ZERO',
            buyboxOrder: 0,
            buyboxPrice: 0,
            secondBuyboxPrice: 0.001,
            thirdBuyboxPrice: -10,
            hasMultipleSeller: 'yes',
          },
          {
            barcode: 'B-HUGE',
            buyboxOrder: 3_000_000_000,
            buyboxPrice: 10_000_000_000,
            secondBuyboxPrice: Number.POSITIVE_INFINITY,
            thirdBuyboxPrice: Number.NaN,
            hasMultipleSeller: null,
          },
          {
            barcode: 'B-FRAC',
            buyboxOrder: 1.5,
            buyboxPrice: -0.01,
            secondBuyboxPrice: 9_999_999_999.999,
            thirdBuyboxPrice: 9_999_999_999.99,
            hasMultipleSeller: true,
          },
        ],
      },
      ['B-MISSING', 'B-ZERO', 'B-HUGE', 'B-FRAC'],
    );
    expect(res.invalid).toBe(0);
    expect(res.items).toEqual([
      {
        barcode: 'B-MISSING',
        buyboxOrder: null,
        buyboxPrice: null,
        secondPrice: null,
        thirdPrice: null,
        hasMultipleSeller: null,
      },
      {
        barcode: 'B-ZERO',
        buyboxOrder: null,
        buyboxPrice: null,
        secondPrice: null,
        thirdPrice: null,
        hasMultipleSeller: null,
      },
      {
        barcode: 'B-HUGE',
        buyboxOrder: null,
        buyboxPrice: null,
        secondPrice: null,
        thirdPrice: null,
        hasMultipleSeller: null,
      },
      {
        barcode: 'B-FRAC',
        buyboxOrder: null,
        buyboxPrice: null,
        secondPrice: null,
        thirdPrice: '9999999999.99',
        hasMultipleSeller: true,
      },
    ]);
  });

  it('drops unrequested, duplicate, and malformed records and counts them in invalid', () => {
    const res = parseBuyboxInfo(
      {
        buyboxInfo: [
          null,
          [],
          { buyboxOrder: 1 },
          { barcode: '   ', buyboxOrder: 1 },
          entry({ barcode: 'UNREQUESTED' }),
          entry({ barcode: 'B1', buyboxOrder: 1, buyboxPrice: 100 }),
          entry({ barcode: 'B1', buyboxOrder: 2, buyboxPrice: 90 }),
        ],
      },
      ['B1', 'B2'],
    );
    expect(res.invalid).toBe(6);
    expect(res.items).toEqual([
      {
        barcode: 'B1',
        buyboxOrder: 1,
        buyboxPrice: '100.00',
        secondPrice: '205.50',
        thirdPrice: '210.00',
        hasMultipleSeller: true,
      },
    ]);
  });

  it('handles empty responses and rejects malformed bodies', () => {
    const empty = { items: [], invalid: 0 };
    expect(parseBuyboxInfo(null, ['B1'])).toEqual(empty);
    expect(parseBuyboxInfo({ buyboxInfo: null }, ['B1'])).toEqual(empty);
    expect(parseBuyboxInfo({ buyboxInfo: [] }, ['B1'])).toEqual(empty);

    for (const bad of [
      undefined,
      {},
      [],
      'not-json',
      42,
      { buyboxInfo: 'nope' },
      { buyboxInfo: {} },
    ]) {
      expect(() => parseBuyboxInfo(bad, ['B1'])).toThrow(
        'CHANNEL_BAD_RESPONSE',
      );
    }
  });
});

describe('TrendyolAdapter.listBuybox', () => {
  const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };

  it('posts 1-10 barcodes to the official buybox-information endpoint', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ buyboxInfo: [entry()] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const adapter = new TrendyolAdapter('https://x.test', fetchImpl as never);
    const res = await adapter.listBuybox(creds, ['8690000000001']);
    expect(res.items).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://x.test/integration/product/sellers/123/products/buybox-information',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      barcodes: ['8690000000001'],
    });
  });

  it('rejects empty, >10, blank, or duplicate barcode lists without calling Trendyol', async () => {
    const fetchImpl = vi.fn();
    const adapter = new TrendyolAdapter('https://x.test', fetchImpl as never);
    const eleven = Array.from(
      { length: BUYBOX_BATCH_MAX + 1 },
      (_, i) => `B-${i}`,
    );
    for (const bad of [[], eleven, [''], ['B1', 'B1']]) {
      await expect(adapter.listBuybox(creds, bad)).rejects.toMatchObject({
        code: 'SYNC_INVALID_PAYLOAD',
      });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('parseBuyboxPayload', () => {
  it('accepts only an empty object', () => {
    expect(parseBuyboxPayload({})).toEqual({});
    for (const bad of [{ extra: 1 }, null, undefined, [], 'x']) {
      expect(() => parseBuyboxPayload(bad)).toThrow('SYNC_INVALID_PAYLOAD');
    }
  });
});

describe('TrendyolBuyboxSync', () => {
  const makeRefs = (count: number): LinkedExternalRef[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      externalId: `BC-${String(i + 1).padStart(5, '0')}`,
      localId: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    }));

  const setup = (
    opts: {
      channel?: string;
      liveCallsAllowed?: boolean;
      refs?: LinkedExternalRef[];
      listBuybox?: ReturnType<typeof vi.fn>;
      ownBarcodes?: Map<string, string | null>;
    } = {},
  ) => {
    const allRefs = opts.refs ?? makeRefs(3);
    const stats = emptyStats();
    const linkedPage = vi.fn(
      (
        _accountId: string,
        _entityType: string,
        afterId: string | null,
        limit: number,
      ) => {
        const start = afterId
          ? allRefs.findIndex((r) => r.id === afterId) + 1
          : 0;
        return Promise.resolve(allRefs.slice(start, start + limit));
      },
    );
    const listBuybox =
      opts.listBuybox ??
      vi.fn((_creds: unknown, barcodes: string[]) =>
        Promise.resolve({
          items: barcodes.map((barcode) => ({
            barcode,
            buyboxOrder: 1,
            buyboxPrice: '100.00',
            secondPrice: null,
            thirdPrice: null,
            hasMultipleSeller: false,
          })),
          invalid: 0,
        }),
      );
    const upsertMany = vi.fn((_owner: unknown, items: unknown[]) =>
      Promise.resolve({
        created: items.length,
        updated: 0,
        unchanged: 0,
      }),
    );
    const registerKind = vi.fn();
    const ctx = {
      tenantId: 't',
      companyId: 'c',
      channelAccountId: 'acc',
      channel: opts.channel ?? 'trendyol',
      syncJobId: 'j',
      attempt: 1,
      credentials: {},
      liveCallsAllowed: opts.liveCallsAllowed ?? true,
      stats,
      takeRate: vi.fn(() => Promise.resolve()),
      claim: vi.fn(),
      linkLocal: vi.fn(),
    } as unknown as SyncContext;

    const svc = new TrendyolBuyboxSync(
      { registerKind } as never,
      { linkedPage } as never,
      { upsertMany } as never,
      {
        barcodes: () => Promise.resolve(opts.ownBarcodes ?? new Map()),
      } as never,
      { listBuybox } as never,
    );
    return {
      svc,
      ctx,
      stats,
      linkedPage,
      listBuybox,
      upsertMany,
      registerKind,
    };
  };

  it('registers trendyol.buybox.pull with usesLiveApi=true', () => {
    const { svc, registerKind } = setup();
    svc.onModuleInit();
    expect(registerKind).toHaveBeenCalledWith(
      TRENDYOL_BUYBOX_PULL,
      expect.any(Function),
      expect.objectContaining({
        parse: parseBuyboxPayload,
        usesLiveApi: true,
      }),
    );
  });

  it('splits linked variants into batches of 10 and takes rate before every call', async () => {
    const order: string[] = [];
    const { svc, ctx, stats, listBuybox, upsertMany } = setup({
      refs: makeRefs(25),
    });
    (ctx.takeRate as ReturnType<typeof vi.fn>).mockImplementation(() => {
      order.push('rate');
      return Promise.resolve();
    });
    listBuybox.mockImplementation((_creds: unknown, barcodes: string[]) => {
      order.push(`call:${barcodes.length}`);
      return Promise.resolve({
        items: barcodes.map((barcode) => ({
          barcode,
          buyboxOrder: 1,
          buyboxPrice: '150.00',
          secondPrice: null,
          thirdPrice: null,
          hasMultipleSeller: true,
        })),
        invalid: 0,
      });
    });

    const fixed = new Date('2026-12-22T10:00:00.000Z');
    await svc.run(ctx, () => fixed);

    expect(order).toEqual([
      'rate',
      'call:10',
      'rate',
      'call:10',
      'rate',
      'call:5',
    ]);
    expect(upsertMany).toHaveBeenCalledTimes(3);
    expect(stats).toMatchObject({
      processed: 25,
      created: 25,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
  });

  it('makes no call while live calls are off', async () => {
    const { svc, ctx, linkedPage, listBuybox, upsertMany } = setup({
      liveCallsAllowed: false,
    });
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'SYNC_LIVE_CALLS_DISABLED',
    });
    expect(linkedPage).not.toHaveBeenCalled();
    expect(listBuybox).not.toHaveBeenCalled();
    expect(ctx.takeRate).not.toHaveBeenCalled();
    expect(upsertMany).not.toHaveBeenCalled();
  });

  it('rejects a non-trendyol channel without calling the API', async () => {
    const { svc, ctx, linkedPage, listBuybox, upsertMany } = setup({
      channel: 'hepsiburada',
    });
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'SYNC_INVALID_PAYLOAD',
    });
    expect(linkedPage).not.toHaveBeenCalled();
    expect(listBuybox).not.toHaveBeenCalled();
    expect(ctx.takeRate).not.toHaveBeenCalled();
    expect(upsertMany).not.toHaveBeenCalled();
  });

  it('counts barcodes missing from the response as skipped and does not pass them to upsertMany', async () => {
    const refs = makeRefs(3);
    const listBuybox = vi.fn(() =>
      Promise.resolve({
        items: [
          {
            barcode: refs[0].externalId,
            buyboxOrder: 2,
            buyboxPrice: '99.90',
            secondPrice: '105.00',
            thirdPrice: null,
            hasMultipleSeller: true,
          },
        ],
        invalid: 1,
      }),
    );
    const { svc, ctx, stats, upsertMany } = setup({ refs, listBuybox });

    await svc.run(ctx, () => new Date('2026-12-22T10:00:00.000Z'));

    expect(upsertMany).toHaveBeenCalledTimes(1);
    expect(upsertMany).toHaveBeenCalledWith(
      { companyId: 'c', channelAccountId: 'acc', channel: 'trendyol' },
      [
        {
          variantId: refs[0].localId,
          barcode: refs[0].externalId,
          buyboxOrder: 2,
          buyboxPrice: '99.90',
          secondPrice: '105.00',
          thirdPrice: null,
          hasMultipleSeller: true,
          checkedAt: new Date('2026-12-22T10:00:00.000Z'),
        },
      ],
    );
    // 2 barcodes not returned + 1 invalid from parser = 3 skipped.
    expect(stats).toMatchObject({
      processed: 1,
      created: 1,
      skipped: 3,
    });
  });

  it('processes up to 5000 variants and throws CHANNEL_PAGE_LIMIT after writing when exceeded', async () => {
    const { svc, ctx, stats, listBuybox, upsertMany } = setup({
      refs: makeRefs(MAX_BUYBOX_VARIANTS + 1),
    });

    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'CHANNEL_PAGE_LIMIT',
    });

    expect(listBuybox).toHaveBeenCalledTimes(
      MAX_BUYBOX_VARIANTS / BUYBOX_BATCH_MAX,
    );
    expect(upsertMany).toHaveBeenCalledTimes(
      MAX_BUYBOX_VARIANTS / BUYBOX_BATCH_MAX,
    );
    expect(stats.processed).toBe(MAX_BUYBOX_VARIANTS);
    expect(stats.created).toBe(MAX_BUYBOX_VARIANTS);
  });

  it('succeeds when there are exactly 5000 linked variants', async () => {
    const { svc, ctx, stats, listBuybox } = setup({
      refs: makeRefs(MAX_BUYBOX_VARIANTS),
    });
    await svc.run(ctx);
    expect(listBuybox).toHaveBeenCalledTimes(
      MAX_BUYBOX_VARIANTS / BUYBOX_BATCH_MAX,
    );
    expect(stats.processed).toBe(MAX_BUYBOX_VARIANTS);
  });

  // The duplicate refs sit on different pages (200 per page) and in both orders.
  it.each([
    ['last', 250],
    ['first', 0],
  ])(
    'reads one barcode per variant and prefers its own barcode (own ref %s)',
    async (_name, ownIndex) => {
      const refs = makeRefs(251);
      const shared = refs[0].localId;
      refs[250] = { ...refs[250], localId: shared };
      const own = refs[ownIndex].externalId;
      const other = refs[ownIndex === 0 ? 250 : 0].externalId;
      const { svc, ctx, stats, listBuybox, upsertMany } = setup({
        refs,
        ownBarcodes: new Map([[shared, own]]),
      });

      await svc.run(ctx);

      const asked = listBuybox.mock.calls.flatMap((c) => c[1] as string[]);
      expect(asked).toHaveLength(250);
      expect(asked).toContain(own);
      expect(asked).not.toContain(other);
      const written = upsertMany.mock.calls
        .flatMap((c) => c[1] as { variantId: string; barcode: string }[])
        .filter((i) => i.variantId === shared);
      expect(written.map((i) => i.barcode)).toEqual([own]);
      expect(stats).toMatchObject({ processed: 250, skipped: 1 });
    },
  );

  const answer = (barcodes: string[]) => ({
    items: barcodes.map((barcode) => ({
      barcode,
      buyboxOrder: 1,
      buyboxPrice: '100.00',
      secondPrice: null,
      thirdPrice: null,
      hasMultipleSeller: false,
    })),
    invalid: 0,
  });

  it('reads the other batches after a rejected one, then fails the job', async () => {
    const listBuybox = vi
      .fn()
      .mockRejectedValueOnce(new SyncError('CHANNEL_REJECTED_400', 'permanent'))
      .mockImplementation((_c: unknown, b: string[]) =>
        Promise.resolve(answer(b)),
      );
    const { svc, ctx, stats } = setup({ refs: makeRefs(25), listBuybox });
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'CHANNEL_REJECTED_400',
    });
    expect(listBuybox).toHaveBeenCalledTimes(3);
    expect(stats).toMatchObject({ processed: 15, skipped: 10 });
  });

  it('gives up after 5 rejected batches in a row', async () => {
    const listBuybox = vi
      .fn()
      .mockRejectedValue(new SyncError('CHANNEL_REJECTED_404', 'permanent'));
    const { svc, ctx } = setup({ refs: makeRefs(100), listBuybox });
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'CHANNEL_REJECTED_404',
    });
    expect(listBuybox).toHaveBeenCalledTimes(5);
  });

  it('stops at once on any other error', async () => {
    const listBuybox = vi
      .fn()
      .mockRejectedValue(new SyncError('CHANNEL_UNAVAILABLE', 'transient'));
    const { svc, ctx } = setup({ refs: makeRefs(25), listBuybox });
    await expect(svc.run(ctx)).rejects.toMatchObject({
      code: 'CHANNEL_UNAVAILABLE',
    });
    expect(listBuybox).toHaveBeenCalledTimes(1);
  });
});
