import { describe, expect, it, vi } from 'vitest';
import { TrendyolAdapter } from './trendyol.adapter.js';

const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };
const lines = [
  { lineId: 111, quantity: 2 },
  { lineId: 222, quantity: 1 },
];
const ok = () => Promise.resolve(new Response(null, { status: 200 }));
const call = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls[0] as unknown as [string, RequestInit];

describe('TrendyolAdapter package status writes (INT-TY-03c)', () => {
  it('sends Picking with empty params', async () => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.updatePackageStatus(creds, '987', { status: 'Picking', lines });
    const [url, init] = call(f);
    expect(url).toBe(
      'https://x.test/integration/order/sellers/123/shipment-packages/987',
    );
    expect(init.method).toBe('PUT');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toEqual({
      lines,
      params: {},
      status: 'Picking',
    });
  });

  it('sends Invoiced with the invoice number', async () => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.updatePackageStatus(creds, '987', {
      status: 'Invoiced',
      lines,
      invoiceNumber: 'DAP2026000000034',
    });
    expect(JSON.parse(call(f)[1].body as string)).toEqual({
      lines,
      params: { invoiceNumber: 'DAP2026000000034' },
      status: 'Invoiced',
    });
  });

  it('sends unsupplied for the whole package without keeping status', async () => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.markUnsupplied(creds, '987', lines, 500);
    const [url, init] = call(f);
    expect(url).toBe(
      'https://x.test/integration/order/sellers/123/shipment-packages/987/items/unsupplied',
    );
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({
      lines,
      reasonId: 500,
      shouldKeepPreviousStatus: false,
    });
  });

  it('changes the cargo provider of one package', async () => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await a.changeCargoProvider(creds, '987', 'YKMP');
    const [url, init] = call(f);
    expect(url).toBe(
      'https://x.test/integration/order/sellers/123/shipment-packages/987/cargo-providers',
    );
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ cargoProvider: 'YKMP' });
    await expect(a.changeCargoProvider(creds, '9/7', 'YKMP')).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    expect(f).toHaveBeenCalledOnce();
  });

  it('accepts a 2xx with a non-JSON body', async () => {
    const f = vi.fn(() => Promise.resolve(new Response('OK', { status: 200 })));
    const a = new TrendyolAdapter('https://x.test', f as never);
    await expect(
      a.updatePackageStatus(creds, '987', { status: 'Picking', lines }),
    ).resolves.toBeUndefined();
  });

  it('maps a 400 to a SyncError without the marketplace text', async () => {
    const f = vi.fn(() =>
      Promise.resolve(new Response('secret detail', { status: 400 })),
    );
    const a = new TrendyolAdapter('https://x.test', f as never);
    const err = await a
      .updatePackageStatus(creds, '987', { status: 'Picking', lines })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain('secret');
  });

  it.each([
    ['bad package id', 'abc', lines],
    ['no lines', '987', []],
    ['zero quantity', '987', [{ lineId: 1, quantity: 0 }]],
    ['duplicate line', '987', [lines[0], lines[0]]],
    ['unsafe line id', '987', [{ lineId: 2 ** 53, quantity: 1 }]],
  ])('refuses %s without calling Trendyol', async (_n, pkg, ls) => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await expect(
      a.updatePackageStatus(creds, pkg, { status: 'Picking', lines: ls }),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses a bad invoice number or reason without calling Trendyol', async () => {
    const f = vi.fn(ok);
    const a = new TrendyolAdapter('https://x.test', f as never);
    await expect(
      a.updatePackageStatus(creds, '987', {
        status: 'Invoiced',
        lines,
        invoiceNumber: 'X1',
      }),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    await expect(
      a.markUnsupplied(creds, '987', lines, 499 as never),
    ).rejects.toThrow('SYNC_INVALID_PAYLOAD');
    expect(f).not.toHaveBeenCalled();
  });
});
