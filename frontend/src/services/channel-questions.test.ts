import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildChannelQuestionsPath,
  CHANNEL_QUESTION_STATUSES,
  fetchChannelQuestions,
  fetchWaitingQuestionCount,
  pullTrendyolQuestions,
  QUESTION_STATUS_LABEL,
  safeTrendyolUrl,
  totalPages,
} from './channel-questions';

const { bffMock } = vi.hoisted(() => ({ bffMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  bff: (...args: unknown[]) => bffMock(...args),
}));

describe('channel-questions service', () => {
  beforeEach(() => {
    bffMock.mockReset();
  });

  it('builds the BFF query path with only provided parameters', () => {
    expect(buildChannelQuestionsPath()).toBe('channel-questions');
    expect(
      buildChannelQuestionsPath({
        status: 'WAITING',
        page: 2,
        perPage: 20,
        companyId: '3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
      }),
    ).toBe(
      'channel-questions?status=WAITING&page=2&per_page=20&company_id=3f2b8c1e-5d4a-4b6c-9e8f-0a1b2c3d4e5f',
    );
    expect(buildChannelQuestionsPath({ page: 1, perPage: 1 })).toBe(
      'channel-questions?page=1&per_page=1',
    );
  });

  it('has a Turkish label for every valid status', () => {
    for (const status of CHANNEL_QUESTION_STATUSES) {
      expect(QUESTION_STATUS_LABEL[status].length).toBeGreaterThan(0);
    }
  });

  it('fetches paginated questions via bff', async () => {
    const payload = {
      data: [],
      meta: { page: 1, per_page: 20, total: 0, waiting: 3 },
    };
    bffMock.mockResolvedValueOnce(payload);
    await expect(fetchChannelQuestions({ status: 'WAITING', page: 1, perPage: 20 })).resolves.toEqual(
      payload,
    );
    expect(bffMock).toHaveBeenCalledWith('channel-questions?status=WAITING&page=1&per_page=20');
  });

  it('reads waiting count from meta.waiting using a 1-row query', async () => {
    bffMock.mockResolvedValueOnce({
      data: [],
      meta: { page: 1, per_page: 1, total: 12, waiting: 4 },
    });
    await expect(fetchWaitingQuestionCount()).resolves.toBe(4);
    expect(bffMock).toHaveBeenCalledWith('channel-questions?page=1&per_page=1');
  });

  it('triggers read-only Trendyol questions pull with optional days', async () => {
    bffMock.mockResolvedValueOnce({ data: { syncJobId: 'j1', duplicate: false } });
    await pullTrendyolQuestions('c1', 'a1', 14);
    expect(bffMock).toHaveBeenCalledWith(
      'companies/c1/channel-accounts/a1/trendyol/questions-pull',
      { method: 'POST', body: { days: 14 } },
    );

    bffMock.mockResolvedValueOnce({ data: { syncJobId: 'j2', duplicate: true } });
    await pullTrendyolQuestions('c1', 'a1');
    expect(bffMock).toHaveBeenCalledWith(
      'companies/c1/channel-accounts/a1/trendyol/questions-pull',
      { method: 'POST', body: {} },
    );
  });

  it('accepts only https trendyol.com links and rejects unsafe or foreign URLs', () => {
    expect(safeTrendyolUrl('https://www.trendyol.com/p-123')).toBe(
      'https://www.trendyol.com/p-123',
    );
    expect(safeTrendyolUrl('https://trendyol.com/p-123')).toBe('https://trendyol.com/p-123');
    for (const bad of [
      null,
      undefined,
      '',
      'http://www.trendyol.com/p-123',
      'javascript:alert(1)',
      'data:text/html,hi',
      'https://evil.example/p-123',
      'https://trendyol.com.evil.example/p-123',
      'https://user:pass@www.trendyol.com/p-123',
      'not a url',
    ]) {
      expect(safeTrendyolUrl(bad), String(bad)).toBeNull();
    }
  });

  it('computes total page count with a minimum of 1', () => {
    expect(totalPages(0, 20)).toBe(1);
    expect(totalPages(1, 20)).toBe(1);
    expect(totalPages(20, 20)).toBe(1);
    expect(totalPages(21, 20)).toBe(2);
    expect(totalPages(10, 0)).toBe(1);
  });
});
