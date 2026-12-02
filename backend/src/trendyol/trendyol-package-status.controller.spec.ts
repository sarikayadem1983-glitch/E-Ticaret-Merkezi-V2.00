import { describe, expect, it, vi } from 'vitest';
import { SyncError } from '../sync/sync-errors.js';
import {
  parseChannelStatusBody,
  TrendyolPackageStatusController,
} from './trendyol-package-status.controller.js';

const user = { sub: 'u1' } as never;
const baseOrder = {
  id: 'o1',
  companyId: 'c1',
  channel: 'trendyol',
  channelAccountId: 'a1',
  externalOrderNo: '10001/987',
  status: 'created',
  items: [
    { externalLineId: '111', quantity: 2 },
    { externalLineId: '222', quantity: 1 },
  ],
};

function setup(order: Record<string, unknown> = {}, live = true) {
  const orders = {
    channelStatusTarget: vi.fn(() =>
      Promise.resolve({ ...baseOrder, ...order }),
    ),
    recordChannelStatusWrite: vi.fn(() => Promise.resolve()),
  };
  const channels = {
    credentialsFor: vi.fn(() => Promise.resolve({ supplierId: '1' })),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const adapter = {
    updatePackageStatus: vi.fn(() => Promise.resolve()),
    markUnsupplied: vi.fn(() => Promise.resolve()),
  };
  const c = new TrendyolPackageStatusController(
    orders as never,
    channels as never,
    { liveCallsAllowed: live } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { c, orders, adapter, limiter, hits };
}

const code = (e: unknown) =>
  (e as { getResponse(): { code: string } }).getResponse().code;

describe('parseChannelStatusBody', () => {
  it('accepts the three shapes', () => {
    expect(parseChannelStatusBody({ status: 'picking' })).toEqual({
      status: 'picking',
    });
    expect(
      parseChannelStatusBody({
        status: 'invoiced',
        invoiceNumber: 'DAP2026000000034',
      }),
    ).toEqual({ status: 'invoiced', invoiceNumber: 'DAP2026000000034' });
    expect(
      parseChannelStatusBody({ status: 'unsupplied', reasonId: 506 }),
    ).toEqual({ status: 'unsupplied', reasonId: 506 });
  });

  it.each([
    null,
    [],
    { status: 'shipped' },
    { status: 'picking', extra: 1 },
    { status: 'invoiced' },
    { status: 'invoiced', invoiceNumber: 'dap2026000000034' },
    { status: 'invoiced', invoiceNumber: 'DAP1999000000034' },
    { status: 'unsupplied', reasonId: 507 },
    { status: 'unsupplied', reasonId: '500' },
    { status: 'unsupplied', reasonId: 500, invoiceNumber: 'x' },
  ])('refuses %j with 422', (body) => {
    expect(() => parseChannelStatusBody(body)).toThrow('Geçersiz istek');
  });
});

describe('TrendyolPackageStatusController (INT-TY-03c)', () => {
  it('sends Picking with every line and audits it', async () => {
    const { c, adapter, orders } = setup();
    const r = await c.send(user, 'o1', { status: 'picking' });
    expect(adapter.updatePackageStatus).toHaveBeenCalledWith(
      { supplierId: '1' },
      '987',
      {
        status: 'Picking',
        lines: [
          { lineId: 111, quantity: 2 },
          { lineId: 222, quantity: 1 },
        ],
      },
    );
    expect(orders.recordChannelStatusWrite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o1' }),
      { status: 'picking' },
    );
    expect(r).toEqual({ data: { sent: 'picking', localStatus: 'created' } });
  });

  it('sends Invoiced and unsupplied with their parameters', async () => {
    const { c, adapter } = setup({ status: 'picking' });
    await c.send(user, 'o1', {
      status: 'invoiced',
      invoiceNumber: 'DAP2026000000034',
    });
    expect(adapter.updatePackageStatus).toHaveBeenCalledWith(
      expect.anything(),
      '987',
      expect.objectContaining({
        status: 'Invoiced',
        invoiceNumber: 'DAP2026000000034',
      }),
    );
    await c.send(user, 'o1', { status: 'unsupplied', reasonId: 500 });
    expect(adapter.markUnsupplied).toHaveBeenCalledWith(
      expect.anything(),
      '987',
      expect.any(Array),
      500,
    );
  });

  it.each([
    [{ channel: 'manual' }, 'CHANNEL_STATUS_NOT_SUPPORTED'],
    [{ channelAccountId: null }, 'CHANNEL_STATUS_NOT_SUPPORTED'],
    [{ externalOrderNo: '10001' }, 'CHANNEL_STATUS_NOT_SUPPORTED'],
    [{ items: [] }, 'CHANNEL_STATUS_NOT_SUPPORTED'],
    [
      { items: [{ externalLineId: null, quantity: 1 }] },
      'CHANNEL_STATUS_NOT_SUPPORTED',
    ],
    [{ status: 'shipped' }, 'CHANNEL_STATUS_NOT_ALLOWED'],
    [{ status: 'picking' }, 'CHANNEL_STATUS_NOT_ALLOWED'],
  ])('refuses %j before any live call', async (order, expected) => {
    const { c, adapter, limiter } = setup(order);
    const e = await c.send(user, 'o1', { status: 'picking' }).catch((x) => x);
    expect(code(e)).toBe(expected);
    expect(limiter.take).not.toHaveBeenCalled();
    expect(adapter.updatePackageStatus).not.toHaveBeenCalled();
  });

  it('refuses unsupplied after the invoice', async () => {
    const { c, adapter } = setup({ status: 'invoiced' });
    const e = await c
      .send(user, 'o1', { status: 'unsupplied', reasonId: 500 })
      .catch((x) => x);
    expect(code(e)).toBe('CHANNEL_STATUS_NOT_ALLOWED');
    expect(adapter.markUnsupplied).not.toHaveBeenCalled();
  });

  it('locks the same status of the same order for a minute', async () => {
    const { c, hits } = setup();
    await c.send(user, 'o1', { status: 'picking' });
    expect(hits.hit).toHaveBeenCalledWith('channel-status:o1:picking', {
      limit: 1,
      windowMs: 60_000,
    });
  });

  it('reports a timeout as an unknown result, not a rejection', async () => {
    const { c, adapter } = setup();
    adapter.updatePackageStatus.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    const e = await c.send(user, 'o1', { status: 'picking' }).catch((x) => x);
    expect(e.getStatus()).toBe(504);
    expect(code(e)).toBe('CHANNEL_RESULT_UNKNOWN');
  });

  it('refuses while live calls are off', async () => {
    const { c, adapter } = setup({}, false);
    const e = await c.send(user, 'o1', { status: 'picking' }).catch((x) => x);
    expect(code(e)).toBe('SYNC_LIVE_CALLS_DISABLED');
    expect(adapter.updatePackageStatus).not.toHaveBeenCalled();
  });

  it('returns 429 when the account budget is empty', async () => {
    const { c, adapter, limiter } = setup();
    limiter.take.mockResolvedValueOnce({ ok: false } as never);
    const e = await c.send(user, 'o1', { status: 'picking' }).catch((x) => x);
    expect(e.getStatus()).toBe(429);
    expect(adapter.updatePackageStatus).not.toHaveBeenCalled();
  });

  it('maps a Trendyol rejection to 502 without auditing', async () => {
    const { c, adapter, orders } = setup();
    adapter.updatePackageStatus.mockRejectedValueOnce(
      new SyncError('CHANNEL_REJECTED_400', 'permanent') as never,
    );
    const e = await c.send(user, 'o1', { status: 'picking' }).catch((x) => x);
    expect(e.getStatus()).toBe(502);
    expect(code(e)).toBe('CHANNEL_REJECTED_400');
    expect(orders.recordChannelStatusWrite).not.toHaveBeenCalled();
  });

  it('still succeeds when the audit write fails after the live write', async () => {
    const { c, orders } = setup();
    orders.recordChannelStatusWrite.mockRejectedValueOnce(
      new Error('db') as never,
    );
    await expect(c.send(user, 'o1', { status: 'picking' })).resolves.toEqual({
      data: { sent: 'picking', localStatus: 'created' },
    });
  });
});
