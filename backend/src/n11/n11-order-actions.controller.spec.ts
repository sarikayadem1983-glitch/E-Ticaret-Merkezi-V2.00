import { describe, expect, it, vi } from 'vitest';
import type { N11Order } from '../channels/n11.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import {
  N11OrderActionsController,
  N11_SAME_ACTION_LIMIT,
  parseN11CancelBody,
  parseN11EmptyBody,
} from './n11-order-actions.controller.js';

const user = { sub: 'u1' } as never;
const ITEM = '00000000-0000-4000-8000-000000000011';
const line = (id: string, status: string, quantity = 2) => ({
  externalLineId: id,
  n11Id: '5',
  stockCode: 's',
  name: 'n',
  quantity,
  unitPrice: '1.00',
  lineTotal: '1.00',
  discount: '0.00',
  channelDiscount: '0.00',
  vatRate: null,
  productBarcode: null,
  status,
});
function setup(
  o: {
    order?: Record<string, unknown>;
    live?: boolean;
    pkg?: Partial<N11Order> | null;
  } = {},
) {
  const order = {
    id: 'o1',
    companyId: 'c1',
    channel: 'n11',
    channelAccountId: 'a1',
    externalOrderNo: '203/112',
    status: 'created',
    items: [{ id: ITEM, externalLineId: '11', quantity: 2 }],
    ...o.order,
  };
  const orders = {
    channelStatusTarget: vi.fn(async () => order),
    cargoLabelTarget: vi.fn(async () => order),
    recordChannelStatusWrite: vi.fn(async () => undefined),
  };
  const adapter = {
    getPackage: vi.fn(async () =>
      o.pkg === null
        ? null
        : {
            packageId: '112',
            orderNumber: '203',
            orderedAt: new Date(),
            currency: 'TRY',
            status: 'Created',
            lines: [line('11', 'Created'), line('12', 'Picking')],
            cargo: { provider: 'Aras', trackingNumber: null, trackingUrl: null },
            campaignCode: '999',
            shipBy: new Date('2026-12-30T00:00:00Z'),
            ...o.pkg,
          },
    ),
    approveLines: vi.fn(async (_c: unknown, ids: string[]) => ({
      approved: ids,
      refused: [] as string[],
    })),
    cancelLine: vi.fn(async () => undefined),
  };
  const limiter = { take: vi.fn(async () => ({ ok: true })) };
  const hits = { hit: vi.fn(async () => undefined) };
  const controller = new N11OrderActionsController(
    orders as never,
    { credentialsFor: vi.fn(async () => ({ appKey: 'k', appSecret: 's' })) } as never,
    { liveCallsAllowed: o.live ?? true } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { controller, orders, adapter, limiter, hits };
}
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): { code: string } }) => ({
      status: e.getStatus(),
      code: e.getResponse().code,
    }),
  );
const cancelBody = { itemId: ITEM, quantity: 1, reasonId: 61 };
const picking = {
  order: { status: 'picking' },
  pkg: { status: 'Picking', lines: [line('11', 'Picking')] },
};

it('parses bodies strictly', () => {
  expect(parseN11EmptyBody(undefined)).toEqual({});
  expect(() => parseN11EmptyBody({ a: 1 })).toThrow();
  expect(parseN11CancelBody(cancelBody)).toEqual(cancelBody);
  for (const bad of [
    null,
    {},
    { ...cancelBody, x: 1 },
    { ...cancelBody, itemId: '1' },
    { ...cancelBody, quantity: 0 },
    { ...cancelBody, quantity: 1.5 },
    { ...cancelBody, reasonId: 60 },
    { ...cancelBody, reasonId: '61' },
  ])
    expect(() => parseN11CancelBody(bad)).toThrow('Geçersiz istek');
});

describe('approve', () => {
  it('sends only live Created lines and audits', async () => {
    const s = setup();
    expect(await s.controller.approve(user, 'o1', undefined)).toEqual({
      data: { approved: 1, refused: 0 },
    });
    expect(s.adapter.getPackage).toHaveBeenCalledWith(expect.anything(), {
      orderNumber: '203',
      packageId: '112',
    });
    expect(s.adapter.approveLines).toHaveBeenCalledWith(expect.anything(), ['11']);
    expect(s.hits.hit).toHaveBeenCalledWith(
      'n11-order-action:o1:approve',
      N11_SAME_ACTION_LIMIT,
    );
    expect(s.orders.recordChannelStatusWrite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      expect.objectContaining({ status: 'n11_approve', outcome: 'sent' }),
    );
  });

  it('refuses without any write', async () => {
    const cases: [Parameters<typeof setup>[0], number, string][] = [
      [{ live: false }, 422, 'SYNC_LIVE_CALLS_DISABLED'],
      [{ order: { status: 'shipped' } }, 422, 'CHANNEL_STATUS_NOT_ALLOWED'],
      [{ order: { channel: 'trendyol' } }, 422, 'CHANNEL_STATUS_NOT_SUPPORTED'],
      [{ order: { externalOrderNo: '203' } }, 422, 'CHANNEL_STATUS_NOT_SUPPORTED'],
      [{ order: { externalOrderNo: '1/2/3' } }, 422, 'CHANNEL_STATUS_NOT_SUPPORTED'],
      [{ pkg: null }, 422, 'N11_PACKAGE_NOT_FOUND'],
      [{ pkg: { lines: [line('11', 'Picking')] } }, 422, 'N11_NOTHING_TO_APPROVE'],
    ];
    for (const [o, status, code] of cases) {
      const s = setup(o);
      expect(await failure(s.controller.approve(user, 'o1', {}))).toEqual({ status, code });
      expect(s.adapter.approveLines).not.toHaveBeenCalled();
    }
  });

  it('reports an unclear result as unknown and a refusal as 502', async () => {
    const s = setup();
    s.adapter.approveLines.mockRejectedValue(new SyncError('NETWORK_UNAVAILABLE', 'transient'));
    expect(await failure(s.controller.approve(user, 'o1', {}))).toEqual({
      status: 504,
      code: 'CHANNEL_RESULT_UNKNOWN',
    });
    expect(s.orders.recordChannelStatusWrite).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'unknown' }),
    );
    const t = setup();
    t.adapter.approveLines.mockRejectedValue(new SyncError('CHANNEL_REJECTED', 'permanent'));
    expect(await failure(t.controller.approve(user, 'o1', {}))).toMatchObject({ status: 502 });
  });

  it('does not fail a sent write when the audit fails', async () => {
    const s = setup();
    s.orders.recordChannelStatusWrite.mockRejectedValue(new Error('db'));
    expect(await failure(s.controller.approve(user, 'o1', {}))).toBeNull();
  });
});

it('reads cargo info', async () => {
  const s = setup();
  expect(await s.controller.cargo(user, 'o1')).toEqual({
    data: {
      status: 'Created',
      carrier: 'Aras',
      campaignCode: '999',
      trackingNumber: null,
      trackingUrl: null,
      shipBy: '2026-12-30T00:00:00.000Z',
    },
  });
  expect(s.orders.cargoLabelTarget).toHaveBeenCalled();
});

describe('cancel', () => {
  it('cancels a quantity of one Picking line', async () => {
    const s = setup(picking);
    expect(await s.controller.cancel(user, 'o1', cancelBody)).toEqual({
      data: { itemId: ITEM, quantity: 1 },
    });
    expect(s.adapter.cancelLine).toHaveBeenCalledWith(expect.anything(), {
      lineId: '11',
      quantity: 1,
      reasonId: 61,
    });
    expect(s.hits.hit).toHaveBeenCalledWith(
      `n11-order-action:o1:cancel:${ITEM}`,
      N11_SAME_ACTION_LIMIT,
    );
  });

  it('refuses unknown items, Created lines and too many units', async () => {
    const other = '00000000-0000-4000-8000-000000000099';
    const cases: [Parameters<typeof setup>[0], object, number, string][] = [
      [picking, { ...cancelBody, itemId: other }, 404, 'NOT_FOUND'],
      [{}, cancelBody, 422, 'N11_LINE_NOT_CANCELLABLE'],
      [picking, { ...cancelBody, quantity: 3 }, 422, 'N11_CANCEL_QUANTITY'],
      [{ order: { status: 'shipped' } }, cancelBody, 422, 'CHANNEL_STATUS_NOT_ALLOWED'],
    ];
    for (const [o, body, status, code] of cases) {
      const s = setup(o);
      expect(await failure(s.controller.cancel(user, 'o1', body))).toEqual({ status, code });
      expect(s.adapter.cancelLine).not.toHaveBeenCalled();
    }
  });
});
