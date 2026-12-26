import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseApprovedContent,
  parseContentBatchStatus,
  TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  parseContentPushPayload,
  TrendyolContentPush,
} from './trendyol-content-push.sync.js';

const A = '11111111-1111-4111-8111-111111111111';
const P1 = '22222222-2222-4222-8222-222222222222';
const P2 = '33333333-3333-4333-8333-333333333333';
const P3 = '44444444-4444-4444-8444-444444444444';
const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };

describe('Trendyol content adapter (INT-TY-01b)', () => {
  it('finds the approved content holding the barcode', () => {
    const body = {
      content: [
        { contentId: 5, title: 'X', variants: [{ barcode: 'OTHER' }] },
        {
          contentId: 7,
          title: 'Kılıf',
          description: 'Eski',
          variants: [{ barcode: 'B1' }],
        },
      ],
    };
    expect(parseApprovedContent(body, 'B1')).toEqual({
      contentId: '7',
      title: 'Kılıf',
      description: 'Eski',
    });
    expect(parseApprovedContent({ content: [] }, 'B1')).toBeNull();
    expect(() => parseApprovedContent({}, 'B1')).toThrow(
      'CHANNEL_BAD_RESPONSE',
    );
  });

  it('reads the batch outcome without failure texts', () => {
    expect(
      parseContentBatchStatus({
        status: 'COMPLETED',
        items: [
          { status: 'SUCCESS' },
          { status: 'FAILED', failureReasons: ['x'] },
        ],
      }),
    ).toEqual({ completed: true, succeeded: 1, failed: 1 });
    expect(
      parseContentBatchStatus({ status: 'IN_PROGRESS', items: [] }),
    ).toEqual({ completed: false, succeeded: 0, failed: 0 });
  });

  it('posts a partial content update and returns the batch id', async () => {
    const f = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ batchRequestId: 'b-1' }), {
          status: 200,
        }),
      ),
    );
    const a = new TrendyolAdapter('https://x.test', f as never);
    expect(
      await a.updateApprovedContent(creds, [{ contentId: '7', title: 'Yeni' }]),
    ).toBe('b-1');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://x.test/integration/product/sellers/123/products/content-bulk-update',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      items: [{ contentId: 7, title: 'Yeni' }],
    });
  });

  it('refuses empty, unchanged or oversized items without calling Trendyol', async () => {
    const f = vi.fn();
    const a = new TrendyolAdapter('https://x.test', f as never);
    for (const items of [
      [],
      [{ contentId: '7' }],
      [{ contentId: 'x', title: 'a' }],
      [{ contentId: '7', title: 'a'.repeat(101) }],
      [{ contentId: '7', title: ' ' }],
    ]) {
      await expect(a.updateApprovedContent(creds, items)).rejects.toThrow(
        'SYNC_INVALID_PAYLOAD',
      );
    }
    expect(f).not.toHaveBeenCalled();
  });
});

describe('parseContentPushPayload', () => {
  it('accepts 1–20 unique uuids', () => {
    expect(
      parseContentPushPayload({ actorUserId: A, productIds: [P1] }),
    ).toEqual({ actorUserId: A, productIds: [P1] });
  });
  it.each([
    { actorUserId: A, productIds: [] },
    { actorUserId: A, productIds: [P1, P1] },
    {
      actorUserId: A,
      productIds: Array.from(
        { length: 21 },
        (_, i) => `${P1.slice(0, -2)}${String(i).padStart(2, '0')}`,
      ),
    },
    { actorUserId: A, productIds: [P1], extra: 1 },
  ])('refuses %#', (raw) => {
    expect(() => parseContentPushPayload(raw)).toThrow('SYNC_INVALID_PAYLOAD');
  });
});

function setup(
  opts: {
    live?: boolean;
    status?: { completed: boolean; succeeded: number; failed: number };
    titleSuffix?: string;
  } = {},
) {
  const products = {
    contentFor: vi.fn(() =>
      Promise.resolve([
        {
          id: P1,
          name: 'Yeni ad',
          titleSuffix: opts.titleSuffix ?? null,
          description: 'Yeni açıklama',
          variantIds: ['v1'],
        },
        { id: P2, name: 'Aynı', description: '', variantIds: ['v2'] },
        {
          id: P3,
          name: 'a'.repeat(101),
          description: null,
          variantIds: ['v3'],
        },
      ]),
    ),
  };
  const refs = {
    externalIdsByLocal: vi.fn(() =>
      Promise.resolve(
        new Map([
          ['v1', 'B1'],
          ['v2', 'B2'],
          ['v3', 'B3'],
        ]),
      ),
    ),
  };
  const adapter = {
    findApprovedContent: vi.fn((_c: unknown, b: string) =>
      Promise.resolve(
        b === 'B1'
          ? { contentId: '7', title: 'Eski ad', description: 'Yeni açıklama' }
          : b === 'B2'
            ? { contentId: '8', title: 'Aynı', description: 'Var' }
            : null,
      ),
    ),
    updateApprovedContent: vi.fn(() => Promise.resolve('b-1')),
    getContentBatchStatus: vi.fn(() =>
      Promise.resolve(
        opts.status ?? { completed: true, succeeded: 1, failed: 0 },
      ),
    ),
  };
  const ctx = {
    companyId: 'c',
    channelAccountId: 'acc',
    channel: 'trendyol',
    syncJobId: 'j',
    credentials: {},
    liveCallsAllowed: opts.live ?? true,
    stats: emptyStats(),
    takeRate: vi.fn(() => Promise.resolve()),
  } as unknown as SyncContext;
  const handler = new TrendyolContentPush(
    { registerKind: vi.fn() } as never,
    products as never,
    refs as never,
    adapter as never,
  );
  return { handler, ctx, adapter };
}

afterEach(() => vi.useRealTimers());

describe('TrendyolContentPush (INT-TY-01b)', () => {
  it('sends only changed fields; skips equal, empty and too long', async () => {
    vi.useFakeTimers();
    const { handler, ctx, adapter } = setup();
    const done = handler.run(ctx, [P1, P2, P3]);
    await vi.runAllTimersAsync();
    await done;
    expect(adapter.updateApprovedContent).toHaveBeenCalledWith({}, [
      { contentId: '7', title: 'Yeni ad' },
    ]);
    expect(adapter.findApprovedContent).toHaveBeenCalledTimes(2);
    expect(ctx.stats).toMatchObject({
      processed: 3,
      skipped: 2,
      tooLong: 1,
      pushSent: 1,
      pushSucceeded: 1,
      pushFailed: 0,
    });
  });

  it('sends the rule title suffix after the name', async () => {
    vi.useFakeTimers();
    const { handler, ctx, adapter } = setup({ titleSuffix: 'Son Ürünler' });
    const done = handler.run(ctx, [P1]);
    await vi.runAllTimersAsync();
    await done;
    expect(adapter.updateApprovedContent).toHaveBeenCalledWith({}, [
      { contentId: '7', title: 'Yeni ad Son Ürünler' },
    ]);
  });

  it('leaves out a suffix that does not fit instead of skipping the item', async () => {
    vi.useFakeTimers();
    const { handler, ctx, adapter } = setup({ titleSuffix: 'x'.repeat(95) });
    const done = handler.run(ctx, [P1]);
    await vi.runAllTimersAsync();
    await done;
    expect(adapter.updateApprovedContent).toHaveBeenCalledWith({}, [
      { contentId: '7', title: 'Yeni ad' },
    ]);
  });

  it('leaves the outcome pending when the batch does not finish', async () => {
    vi.useFakeTimers();
    const { handler, ctx } = setup({
      status: { completed: false, succeeded: 0, failed: 0 },
    });
    const done = handler.run(ctx, [P1]);
    await vi.runAllTimersAsync();
    await done;
    expect(ctx.stats).toMatchObject({ pushSent: 1, pushPending: 1 });
  });

  it('refuses while live calls are off', async () => {
    const { handler, ctx, adapter } = setup({ live: false });
    await expect(handler.run(ctx, [P1])).rejects.toThrow(
      'SYNC_LIVE_CALLS_DISABLED',
    );
    expect(adapter.findApprovedContent).not.toHaveBeenCalled();
  });
});
