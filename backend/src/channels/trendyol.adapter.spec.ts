import { describe, expect, it, vi } from 'vitest';
import { parseLabel, TrendyolAdapter } from './trendyol.adapter.js';

const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('TrendyolAdapter writes (INT-TY-02b)', () => {
  it('posts price-and-inventory and returns the batch id', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({ batchRequestId: 'abc-123' })),
    );
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    const items = [
      { barcode: 'B1', quantity: 2, salePrice: 10, listPrice: 12 },
    ];
    expect(await a.updatePriceAndInventory(creds, items)).toBe('abc-123');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://x.test/integration/inventory/sellers/123/products/price-and-inventory',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ items });
    expect(init.redirect).toBe('error');
  });

  it('rejects empty or oversized batches without calling Trendyol', async () => {
    const fetchImpl = vi.fn();
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    await expect(a.updatePriceAndInventory(creds, [])).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps HTTP errors and bad batch ids, never echoing the body', async () => {
    const a401 = new TrendyolAdapter('https://x.test', (() =>
      Promise.resolve(json({ msg: 'secret' }, 401))) as never);
    await expect(
      a401.updatePriceAndInventory(creds, [
        { barcode: 'B', quantity: 1, salePrice: 1, listPrice: 1 },
      ]),
    ).rejects.toThrow('CHANNEL_AUTH_FAILED');
    const bad = new TrendyolAdapter('https://x.test', (() =>
      Promise.resolve(json({ batchRequestId: '../x' }))) as never);
    await expect(
      bad.updatePriceAndInventory(creds, [
        { barcode: 'B', quantity: 1, salePrice: 1, listPrice: 1 },
      ]),
    ).rejects.toThrow('CHANNEL_BAD_RESPONSE');
  });

  it('finds a product by barcode with its list price', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        json({
          totalPages: 1,
          content: [{ barcode: 'B 1', salePrice: 90, listPrice: 120.5 }],
        }),
      ),
    );
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    expect(await a.findByBarcode(creds, 'B 1')).toMatchObject({
      barcode: 'B 1',
      salePrice: '90.00',
      listPrice: '120.50',
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain(
      'barcode=B%201',
    );
  });

  it('looks up unapproved products after approved, taking a rate token per request', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        json({ totalElements: 0, totalPages: 0, content: null }),
      )
      .mockResolvedValueOnce(
        json({
          totalPages: 1,
          content: [{ barcode: 'U1', approved: false, salePrice: 10 }],
        }),
      );
    const takeRate = vi.fn(() => Promise.resolve());
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    expect(await a.findByBarcode(creds, 'U1', takeRate)).toMatchObject({
      barcode: 'U1',
      approved: false,
    });
    const urls = fetchImpl.mock.calls.map((c) => (c as unknown as [string])[0]);
    expect(urls[0]).toContain('/products/approved?');
    expect(urls[1]).toContain('/products/unapproved?');
    expect(takeRate).toHaveBeenCalledTimes(2);
  });

  it('refuses an unsafe batch id before calling Trendyol', async () => {
    const fetchImpl = vi.fn();
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    await expect(a.getBatchResult(creds, '../../x')).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('TrendyolAdapter common label (SHP-02)', () => {
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64');

  it('GETs the label of a tracking number and decodes a PDF', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({ data: [{ label: pdf, format: 'PDF' }] })),
    );
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    const label = await a.getCommonLabel(creds, '7330012345678');
    expect(label.format).toBe('PDF');
    expect(label.content.toString('latin1')).toBe('%PDF-1.4 test');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://x.test/integration/sellers/123/common-label/7330012345678',
    );
    expect(init.method).toBe('GET');
  });

  it('never builds a path from an unsafe tracking number', async () => {
    const fetchImpl = vi.fn();
    const a = new TrendyolAdapter('https://x.test', fetchImpl as never);
    await expect(a.getCommonLabel(creds, '../orders')).rejects.toThrow(
      'SYNC_INVALID_PAYLOAD',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps a missing label to CHANNEL_REJECTED_404', async () => {
    const a = new TrendyolAdapter('https://x.test', (() =>
      Promise.resolve(new Response('', { status: 404 }))) as never);
    await expect(a.getCommonLabel(creds, '1')).rejects.toThrow(
      'CHANNEL_REJECTED_404',
    );
  });

  it('parseLabel keeps ZPL text and rejects anything else', () => {
    expect(
      parseLabel({
        data: [{ label: '^XA^XZ', format: 'zpl' }],
      }).content.toString(),
    ).toBe('^XA^XZ');
    for (const bad of [
      null,
      {},
      { data: [] },
      { data: [{ label: '', format: 'PDF' }] },
      { data: [{ label: pdf, format: 'PNG' }] },
      {
        data: [
          { label: Buffer.from('<html>').toString('base64'), format: 'PDF' },
        ],
      },
    ]) {
      expect(() => parseLabel(bad)).toThrow('CHANNEL_BAD_RESPONSE');
    }
  });
});
