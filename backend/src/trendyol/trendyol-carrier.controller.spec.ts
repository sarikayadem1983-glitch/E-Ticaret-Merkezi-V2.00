import { describe, expect, it, vi } from 'vitest';
import { SyncError } from '../sync/sync-errors.js';
import {
  parseChannelCarrierBody,
  TrendyolCarrierController,
} from './trendyol-carrier.controller.js';

const user = { sub: 'u1' } as never;
const baseOrder = {
  id: 'o1',
  companyId: 'c1',
  channel: 'trendyol',
  channelAccountId: 'a1',
  externalOrderNo: '10001/987',
  status: 'created',
  cargoProvider: 'Aras Kargo Marketplace',
  suggestedCarrier: 'HOROZMP',
  suggestedCarrierNote: 'Ağır',
};

function setup(order: Record<string, unknown> = {}, live = true) {
  const orders = {
    channelCarrierTarget: vi.fn(() =>
      Promise.resolve({ ...baseOrder, ...order }),
    ),
    recordChannelCarrierWrite: vi.fn(() => Promise.resolve()),
  };
  const channels = {
    credentialsFor: vi.fn(() => Promise.resolve({ supplierId: '1' })),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const adapter = { changeCargoProvider: vi.fn(() => Promise.resolve()) };
  const c = new TrendyolCarrierController(
    orders as never,
    channels as never,
    { liveCallsAllowed: live } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { c, orders, channels, limiter, hits, adapter };
}

const code = (e: unknown) =>
  (e as { getResponse(): { code: string } }).getResponse().code;
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => ({
      code: code(e),
      status: (e as { getStatus(): number }).getStatus(),
    }),
  );

describe('parseChannelCarrierBody', () => {
  it.each([
    null,
    [],
    {},
    { carrier: 'XYZ' },
    { carrier: 'Aras Kargo' },
    { carrier: 'YKMP', extra: 1 },
  ])('refuses %j', (raw) => {
    expect(() => parseChannelCarrierBody(raw)).toThrow();
  });
});

describe('TrendyolCarrierController', () => {
  it('sends one change and records it; the local carrier stays', async () => {
    const { c, adapter, orders } = setup();
    expect(await c.change(user, 'o1', { carrier: 'HOROZMP' })).toEqual({
      data: { sent: 'HOROZMP', localCarrier: 'Aras Kargo Marketplace' },
    });
    expect(adapter.changeCargoProvider).toHaveBeenCalledExactlyOnceWith(
      { supplierId: '1' },
      '987',
      'HOROZMP',
    );
    expect(orders.recordChannelCarrierWrite).toHaveBeenCalledOnce();
  });

  it.each([
    [{ channel: 'n11' }, 'CHANNEL_CARRIER_NOT_SUPPORTED'],
    [{ channelAccountId: null }, 'CHANNEL_CARRIER_NOT_SUPPORTED'],
    [{ externalOrderNo: '10001' }, 'CHANNEL_CARRIER_NOT_SUPPORTED'],
    [{ status: 'invoiced' }, 'CHANNEL_CARRIER_NOT_ALLOWED'],
    [{ status: 'shipped' }, 'CHANNEL_CARRIER_NOT_ALLOWED'],
    [{ cargoProvider: 'Horoz Lojistik' }, 'CHANNEL_CARRIER_SAME'],
  ])('refuses %j without calling Trendyol', async (order, expected) => {
    const { c, adapter, hits } = setup(order);
    expect(await failure(c.change(user, 'o1', { carrier: 'HOROZMP' }))).toEqual(
      {
        code: expected,
        status: 422,
      },
    );
    expect(adapter.changeCargoProvider).not.toHaveBeenCalled();
    expect(hits.hit).not.toHaveBeenCalled();
  });

  it('refuses while live calls are off', async () => {
    const { c, adapter } = setup({}, false);
    expect(await failure(c.change(user, 'o1', { carrier: 'YKMP' }))).toEqual({
      code: 'SYNC_LIVE_CALLS_DISABLED',
      status: 422,
    });
    expect(adapter.changeCargoProvider).not.toHaveBeenCalled();
  });

  it('does not start the 5-minute cooldown when nothing was sent', async () => {
    const { c, limiter, hits, adapter } = setup();
    limiter.take.mockResolvedValue({ ok: false });
    expect(await failure(c.change(user, 'o1', { carrier: 'YKMP' }))).toEqual({
      code: 'CHANNEL_RATE_LIMITED',
      status: 429,
    });
    expect(hits.hit).toHaveBeenCalledExactlyOnceWith(
      'channel-carrier:u1',
      expect.anything(),
    );
    expect(adapter.changeCargoProvider).not.toHaveBeenCalled();
  });

  it('sends nothing during the cooldown', async () => {
    const { c, hits, adapter } = setup();
    hits.hit
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('429'));
    await expect(c.change(user, 'o1', { carrier: 'YKMP' })).rejects.toThrow(
      '429',
    );
    expect(adapter.changeCargoProvider).not.toHaveBeenCalled();
  });

  it.each([
    ['CHANNEL_TIMEOUT', 'CHANNEL_RESULT_UNKNOWN', 504],
    ['CHANNEL_HTTP_400', 'CHANNEL_HTTP_400', 502],
  ])('maps %s and keeps the suggestion', async (from, to, status) => {
    const { c, adapter, orders } = setup();
    adapter.changeCargoProvider.mockRejectedValue(
      new SyncError(from as never, 'permanent'),
    );
    expect(await failure(c.change(user, 'o1', { carrier: 'YKMP' }))).toEqual({
      code: to,
      status,
    });
    expect(orders.recordChannelCarrierWrite).not.toHaveBeenCalled();
  });

  it('stays a success when only the audit fails', async () => {
    const { c, orders } = setup();
    orders.recordChannelCarrierWrite.mockRejectedValue(new Error('db'));
    await expect(
      c.change(user, 'o1', { carrier: 'YKMP' }),
    ).resolves.toMatchObject({ data: { sent: 'YKMP' } });
  });
});
