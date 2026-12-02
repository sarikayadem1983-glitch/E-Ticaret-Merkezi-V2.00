import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { parseClaimPage } from '../channels/trendyol.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import {
  claimItemHash,
  parseClaimsPayload,
  TrendyolClaimsSync,
} from './trendyol-claims.sync.js';

const claim = (over: Record<string, unknown> = {}) => ({
  id: 'c1a2-0001',
  orderNumber: '10001',
  items: [
    {
      orderLine: { id: 501, barcode: 'B1' },
      claimItems: [
        { id: 'ci-1', claimItemStatus: { name: 'Accepted' } },
        { id: 'ci-2', claimItemStatus: { name: 'WaitingInAction' } },
      ],
    },
  ],
  ...over,
});

describe('parseClaimPage (INT-TY-03b)', () => {
  it('reads an empty body or a page without content as no claims', () => {
    const none = { items: [], totalPages: 0, invalid: 0 };
    expect(parseClaimPage(null)).toEqual(none);
    expect(parseClaimPage({ totalElements: 0, totalPages: 0 })).toEqual(none);
    expect(
      parseClaimPage({ totalElements: 0, totalPages: 0, content: null }),
    ).toEqual(none);
    expect(() => parseClaimPage({ totalElements: 3 })).toThrow(
      'CHANNEL_BAD_RESPONSE',
    );
  });

  it('maps every claim item as one unit of its order line', () => {
    const page = parseClaimPage({ content: [claim()], totalPages: 2 });
    expect(page).toEqual({
      items: [
        {
          claimId: 'c1a2-0001',
          claimItemId: 'ci-1',
          orderNumber: '10001',
          orderLineId: '501',
          status: 'Accepted',
        },
        {
          claimId: 'c1a2-0001',
          claimItemId: 'ci-2',
          orderNumber: '10001',
          orderLineId: '501',
          status: 'WaitingInAction',
        },
      ],
      totalPages: 2,
      invalid: 0,
    });
  });

  it('counts malformed claims and items instead of failing', () => {
    const page = parseClaimPage({
      content: [
        null,
        claim({ orderNumber: '../x' }),
        claim({ items: [{ orderLine: null, claimItems: [] }] }),
        claim({
          items: [
            {
              orderLine: { id: 501 },
              claimItems: [
                { id: 'bad id', claimItemStatus: { name: 'Accepted' } },
                { id: 'ci-3', claimItemStatus: { name: 'Acc<script>' } },
                { id: 'ci-4' },
              ],
            },
          ],
        }),
      ],
    });
    expect(page.items).toEqual([]);
    expect(page.invalid).toBe(6);
  });

  it('rejects a body without content', () => {
    expect(() => parseClaimPage({})).toThrow();
  });
});

describe('TrendyolClaimsSync (INT-TY-03b)', () => {
  const setup = (result: string, liveCallsAllowed = true) => {
    const stats = emptyStats();
    const items = parseClaimPage({ content: [claim()], totalPages: 1 }).items;
    const adapter = {
      listClaims: vi.fn(() =>
        Promise.resolve({ items, totalPages: 1, invalid: 1 }),
      ),
    };
    const orders = {
      applyChannelReturn: vi.fn(
        async (
          _ret: unknown,
          deps: {
            claim: (tx: unknown) => Promise<unknown>;
            link: (a: string, b: string, tx: unknown) => Promise<void>;
          },
        ) => {
          await deps.claim('tx');
          await deps.link('r', 'item', 'tx');
          return result;
        },
      ),
    };
    const claimRef = vi.fn(() =>
      Promise.resolve({
        decision: 'created',
        refId: 'r',
        localId: null,
        needsImport: true,
      }),
    );
    const ctx = {
      companyId: 'c',
      channelAccountId: 'acc',
      channel: 'trendyol',
      syncJobId: 'j',
      credentials: {},
      liveCallsAllowed,
      stats,
      takeRate: vi.fn(() => Promise.resolve()),
      claim: claimRef,
      linkLocal: vi.fn(() => Promise.resolve()),
    } as unknown as SyncContext;
    const svc = new TrendyolClaimsSync(
      { registerKind: vi.fn() } as never,
      orders as never,
      adapter as never,
    );
    return { svc, ctx, stats, orders, adapter, claimRef };
  };

  it('restocks accepted items only and claims them as claim_item', async () => {
    const { svc, ctx, stats, orders, claimRef } = setup('restocked');
    await svc.run(ctx, 3, new Date(1_764_000_000_000));
    expect(orders.applyChannelReturn).toHaveBeenCalledTimes(1);
    expect(orders.applyChannelReturn.mock.calls[0][0]).toEqual({
      channelAccountId: 'acc',
      orderNumber: '10001',
      orderLineId: '501',
    });
    expect(claimRef).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'claim_item', externalId: 'ci-1' }),
      'tx',
    );
    expect(stats).toMatchObject({
      returnsRestocked: 1,
      returnsPending: 1,
      skipped: 1,
    });
  });

  it('counts unstocked lines and orders not imported yet', async () => {
    const a = setup('not_stocked');
    await a.svc.run(a.ctx, 3);
    expect(a.stats.returnsNotStocked).toBe(1);
    const b = setup('order_missing');
    await b.svc.run(b.ctx, 3);
    expect(b.stats.returnsOrderMissing).toBe(1);
  });

  it('counts an over-returned item and keeps going', async () => {
    const a = setup('restocked');
    a.orders.applyChannelReturn.mockRejectedValueOnce(
      new ConflictException({ code: 'STOCK_RETURN_EXCEEDS', message: 'x' }),
    );
    await a.svc.run(a.ctx, 3);
    expect(a.stats.returnsRejected).toBe(1);
    const b = setup('restocked');
    b.orders.applyChannelReturn.mockRejectedValueOnce(new Error('db down'));
    await expect(b.svc.run(b.ctx, 3)).rejects.toThrow('db down');
  });

  it('walks 14-day windows back over the requested days (claims filter on creation date)', async () => {
    const { svc, ctx, adapter } = setup('restocked');
    const now = new Date(1_764_000_000_000);
    await svc.run(ctx, 30, now);
    const calls = adapter.listClaims.mock.calls as unknown as [
      unknown,
      Date,
      Date,
    ][];
    const day = 86_400_000;
    expect(
      calls.map(([, s, e]) => [
        (now.getTime() - s.getTime()) / day,
        (now.getTime() - e.getTime()) / day,
      ]),
    ).toEqual([
      [14, 0],
      [28, 14],
      [30, 28],
    ]);
  });

  it('accepts 1-60 days only', () => {
    expect(parseClaimsPayload({ days: 60 })).toEqual({ days: 60 });
    for (const bad of [
      { days: 0 },
      { days: 61 },
      { days: 1.5 },
      {},
      { days: 3, x: 1 },
    ]) {
      expect(() => parseClaimsPayload(bad)).toThrow();
    }
  });

  it('makes no call while live calls are off', async () => {
    const { svc, ctx, adapter } = setup('restocked', false);
    await expect(svc.run(ctx, 3)).rejects.toMatchObject({
      code: 'SYNC_LIVE_CALLS_DISABLED',
    });
    expect(adapter.listClaims).not.toHaveBeenCalled();
  });

  it('hashes the stored claim item stably', () => {
    const [i] = parseClaimPage({ content: [claim()] }).items;
    expect(claimItemHash(i)).toMatch(/^[0-9a-f]{64}$/);
    expect(claimItemHash(i)).toBe(claimItemHash({ ...i }));
  });
});
