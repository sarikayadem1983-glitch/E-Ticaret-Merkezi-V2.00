import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildChannelBuyboxPath,
  BUYBOX_STATUS_LABEL,
  CHANNEL_BUYBOX_STATUSES,
  fetchChannelBuybox,
  priceDiff,
  pullTrendyolBuybox,
  totalPages,
} from './channel-buybox';

const { bffMock } = vi.hoisted(() => ({ bffMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  bff: (...args: unknown[]) => bffMock(...args),
}));

describe('channel-buybox service', () => {
  beforeEach(() => {
    bffMock.mockReset();
  });

  it('builds the BFF query path with only provided parameters', () => {
    expect(buildChannelBuyboxPath()).toBe('channel-buybox');
    expect(
      buildChannelBuyboxPath({
        status: 'LOST',
        page: 2,
        perPage: 20,
        companyId: '3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
      }),
    ).toBe(
      'channel-buybox?status=LOST&page=2&per_page=20&company_id=3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
    );
    expect(buildChannelBuyboxPath({ page: 1, perPage: 10 })).toBe(
      'channel-buybox?page=1&per_page=10',
    );
  });

  it('has a Turkish label for every valid status', () => {
    for (const status of CHANNEL_BUYBOX_STATUSES) {
      expect(BUYBOX_STATUS_LABEL[status].length).toBeGreaterThan(0);
    }
  });

  it('fetches paginated buybox rows via bff', async () => {
    const payload = {
      data: [],
      meta: {
        page: 1,
        per_page: 20,
        total: 0,
        won: 3,
        lost: 1,
        unknown: 0,
        lastCheckedAt: '2026-12-22T08:00:00.000Z',
      },
    };
    bffMock.mockResolvedValueOnce(payload);
    await expect(
      fetchChannelBuybox({ status: 'LOST', page: 1, perPage: 20 }),
    ).resolves.toEqual(payload);
    expect(bffMock).toHaveBeenCalledWith(
      'channel-buybox?status=LOST&page=1&per_page=20',
    );
  });

  it('triggers read-only Trendyol buybox pull without a body', async () => {
    bffMock.mockResolvedValueOnce({ data: { syncJobId: 'j1', duplicate: false } });
    await pullTrendyolBuybox('c1', 'a1');
    expect(bffMock).toHaveBeenCalledWith(
      'companies/c1/channel-accounts/a1/trendyol/buybox-pull',
      { method: 'POST' },
    );
  });

  it('computes exact price differences without float drift and returns null on missing values', () => {
    expect(priceDiff('1850.00', '1835.00')).toEqual({
      sign: '+',
      amount: '15.00',
      kurus: 1500,
    });
    expect(priceDiff('740.10', '765.20')).toEqual({
      sign: '-',
      amount: '25.10',
      kurus: -2510,
    });
    expect(priceDiff('100.00', '100.00')).toEqual({
      sign: '',
      amount: '0.00',
      kurus: 0,
    });
    expect(priceDiff(null, '100.00')).toBeNull();
    expect(priceDiff('100.00', null)).toBeNull();
    expect(priceDiff('bad', '100.00')).toBeNull();
  });

  it('computes total page count with a minimum of 1', () => {
    expect(totalPages(0, 20)).toBe(1);
    expect(totalPages(1, 20)).toBe(1);
    expect(totalPages(20, 20)).toBe(1);
    expect(totalPages(21, 20)).toBe(2);
    expect(totalPages(10, 0)).toBe(1);
  });
});
