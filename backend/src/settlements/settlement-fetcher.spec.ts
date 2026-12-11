import { BadGatewayException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  HepsiburadaSettlementFetcher,
  TrendyolSettlementFetcher,
} from './settlement-fetcher.js';

describe('Settlement fetchers (STL-01)', () => {
  const window = {
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date('2026-12-10T23:59:59.000Z'),
  };

  it('normalizes Trendyol finance settlements response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          {
            id: 'TY-STL-1001',
            orderNumber: 'TY-ORD-99',
            transactionType: 'Sale',
            credit: 500.0,
            commissionAmount: 75.0,
            deductionAmount: 15.5,
            sellerRevenue: 409.5,
            transactionDate: Date.parse('2026-12-05T12:00:00.000Z'),
          },
        ],
      }),
    });

    const fetcher = new TrendyolSettlementFetcher(
      'https://apigw.trendyol.com',
      fetchMock as unknown as typeof globalThis.fetch,
    );
    const items = await fetcher.fetch(
      { sellerId: '12345', apiKey: 'k', apiSecret: 's' },
      window,
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalSettlementId: 'TY-STL-1001',
      externalOrderNo: 'TY-ORD-99',
      transactionType: 'sale',
      grossAmount: '500.00',
      commissionAmount: '75.00',
      deductionAmount: '15.50',
      netAmount: '409.50',
      currency: 'TRY',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('normalizes Hepsiburada finance transactions response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            transactionId: 'HB-TX-2001',
            orderNumber: 'HB-ORD-88',
            transactionType: 'Satış',
            totalAmount: 300,
            commissionAmount: 45,
            deductionAmount: 10,
            netAmount: 245,
            transactionDate: '2026-12-06T10:30:00.000Z',
          },
        ],
      }),
    });

    const fetcher = new HepsiburadaSettlementFetcher(
      'https://mpop.hepsiburada.com',
      fetchMock as unknown as typeof globalThis.fetch,
    );
    const items = await fetcher.fetch(
      { merchantId: 'M-1', username: 'u', password: 'p' },
      window,
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalSettlementId: 'HB-TX-2001',
      externalOrderNo: 'HB-ORD-88',
      transactionType: 'sale',
      grossAmount: '300.00',
      commissionAmount: '45.00',
      deductionAmount: '10.00',
      netAmount: '245.00',
    });
  });

  it('throws BadGatewayException when channel API returns non-2xx', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 502 });
    const fetcher = new TrendyolSettlementFetcher(
      'https://apigw.trendyol.com',
      fetchMock as unknown as typeof globalThis.fetch,
    );
    await expect(
      fetcher.fetch({ sellerId: '123', apiKey: 'k', apiSecret: 's' }, window),
    ).rejects.toThrow(BadGatewayException);
  });
});
