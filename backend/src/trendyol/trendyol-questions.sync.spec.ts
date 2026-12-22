import { describe, expect, it, vi } from 'vitest';
import {
  parseQuestionPage,
  TrendyolAdapter,
} from '../channels/trendyol.adapter.js';
import { emptyStats, type SyncContext } from '../sync/sync.types.js';
import { MAX_PAGES } from './trendyol-products.sync.js';
import {
  parseQuestionsPayload,
  TRENDYOL_QUESTIONS_PULL,
  TrendyolQuestionsSync,
} from './trendyol-questions.sync.js';

const question = (over: Record<string, unknown> = {}) => ({
  id: 9001,
  text: 'Bu ürünün kumaşı nedir?',
  status: 'WAITING_FOR_ANSWER',
  creationDate: 1_764_000_000_000,
  productName: 'Pamuklu Tişört',
  productMainId: 'TSHIRT-001',
  webUrl: 'https://www.trendyol.com/marka/pamuklu-tisort-p-12345',
  imageUrl: 'https://cdn.dsmcdn.com/img.jpg',
  customerId: 777888999,
  userName: 'Gizli Müşteri',
  public: true,
  ...over,
});

describe('parseQuestionPage', () => {
  it('reads an empty body or a page without content as no questions', () => {
    const none = { items: [], totalPages: 0, invalid: 0 };
    expect(parseQuestionPage(null)).toEqual(none);
    expect(parseQuestionPage({ totalElements: 0, totalPages: 0 })).toEqual(
      none,
    );
    expect(
      parseQuestionPage({ totalElements: 0, totalPages: 0, content: null }),
    ).toEqual(none);
    expect(parseQuestionPage({ content: [], totalPages: 0 })).toEqual(none);
    expect(() => parseQuestionPage({ totalElements: 3 })).toThrow(
      'CHANNEL_BAD_RESPONSE',
    );
    expect(() => parseQuestionPage({})).toThrow('CHANNEL_BAD_RESPONSE');
  });

  it('maps valid questions, statuses and answers without leaking customer PII', () => {
    const page = parseQuestionPage({
      totalPages: 2,
      content: [
        question(),
        question({
          id: 9002,
          status: 'ANSWERED',
          answer: {
            text: '%100 organik pamuktur.',
            creationDate: 1_764_000_500_000,
          },
        }),
        question({ id: 9003, status: 'REPORTED' }),
        question({ id: 9004, status: 'REJECTED' }),
        question({ id: 9005, status: 'UNANSWERED' }),
      ],
    });
    expect(page.invalid).toBe(0);
    expect(page.totalPages).toBe(2);
    expect(page.items).toHaveLength(5);
    expect(page.items.map((i) => i.status)).toEqual([
      'WAITING',
      'ANSWERED',
      'REPORTED',
      'REJECTED',
      'UNANSWERED',
    ]);
    expect(page.items[0]).toEqual({
      externalId: '9001',
      status: 'WAITING',
      questionText: 'Bu ürünün kumaşı nedir?',
      productName: 'Pamuklu Tişört',
      productRef: 'TSHIRT-001',
      productUrl: 'https://www.trendyol.com/marka/pamuklu-tisort-p-12345',
      answerText: null,
      askedAt: new Date(1_764_000_000_000),
      answeredAt: null,
    });
    expect(page.items[1]).toMatchObject({
      externalId: '9002',
      status: 'ANSWERED',
      answerText: '%100 organik pamuktur.',
      answeredAt: new Date(1_764_000_500_000),
    });
    // KVKK: customerId and userName never appear in parsed output.
    for (const item of page.items) {
      expect(item).not.toHaveProperty('customerId');
      expect(item).not.toHaveProperty('userName');
    }
    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain('777888999');
    expect(serialized).not.toContain('Gizli Müşteri');
  });

  it('truncates long strings to column limits without splitting surrogate pairs', () => {
    const page = parseQuestionPage({
      totalPages: 1,
      content: [
        question({
          productName: '😀'.repeat(600),
          productMainId: 'A'.repeat(200),
        }),
      ],
    });
    expect(page.invalid).toBe(0);
    expect(Array.from(page.items[0].productName ?? '')).toHaveLength(500);
    expect(page.items[0].productRef).toHaveLength(120);
  });

  it('counts malformed questions and unknown statuses instead of failing', () => {
    const page = parseQuestionPage({
      totalPages: 1,
      content: [
        null,
        [],
        question({ id: '../bad' }),
        question({ id: 0 }),
        question({ text: '   ' }),
        question({ text: null }),
        question({ creationDate: 0 }),
        question({ creationDate: 'invalid' }),
        question({ status: 'PENDING' }),
        question({ status: 'UNKNOWN_STATUS' }),
        question({ id: 9010 }),
      ],
    });
    expect(page.invalid).toBe(10);
    expect(page.items).toHaveLength(1);
    expect(page.items[0].externalId).toBe('9010');
  });

  it('keeps only https trendyol.com / *.trendyol.com URLs and drops foreign or unsafe URLs', () => {
    const parseUrl = (webUrl: unknown) =>
      parseQuestionPage({
        totalPages: 1,
        content: [question({ webUrl })],
      }).items[0].productUrl;

    expect(parseUrl('https://www.trendyol.com/p/1')).toBe(
      'https://www.trendyol.com/p/1',
    );
    expect(parseUrl('https://trendyol.com/p/1')).toBe(
      'https://trendyol.com/p/1',
    );
    expect(parseUrl('https://m.trendyol.com/p/1?a=1')).toBe(
      'https://m.trendyol.com/p/1?a=1',
    );

    for (const bad of [
      'http://www.trendyol.com/p/1',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://evil.com/p/1',
      'https://evil-trendyol.com/p/1',
      'https://trendyol.com.evil.com/p/1',
      'https://trendyol.com@evil.com/p/1',
      'https://www.trendyol.com/a b',
      `https://www.trendyol.com/${'a'.repeat(1000)}`,
      '',
      null,
    ]) {
      expect(parseUrl(bad)).toBeNull();
    }
  });
});

describe('TrendyolAdapter.listQuestions', () => {
  const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };

  it('calls the official Q&A filter endpoint and clamps size to 50', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ content: [question()], totalPages: 1 }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );
    const adapter = new TrendyolAdapter('https://x.test', fetchImpl as never);
    const start = new Date(1_764_000_000_000);
    const end = new Date(1_764_086_400_000);
    const page = await adapter.listQuestions(creds, start, end, 0, 100);
    expect(page.items).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://x.test/integration/qna/sellers/123/questions/filter?startDate=${start.getTime()}&endDate=${end.getTime()}&page=0&size=50&orderByField=LastModifiedDate&orderByDirection=ASC`,
    );
    expect(init.method).toBe('GET');
  });
});

describe('parseQuestionsPayload', () => {
  it('accepts integer days 1-60 only', () => {
    expect(parseQuestionsPayload({ days: 1 })).toEqual({ days: 1 });
    expect(parseQuestionsPayload({ days: 14 })).toEqual({ days: 14 });
    expect(parseQuestionsPayload({ days: 60 })).toEqual({ days: 60 });
    for (const bad of [
      { days: 0 },
      { days: 61 },
      { days: -1 },
      { days: 1.5 },
      { days: '14' },
      { days: 14, extra: 1 },
      {},
      null,
      [],
    ]) {
      expect(() => parseQuestionsPayload(bad)).toThrow();
    }
  });
});

it('drops NUL characters, which Postgres text cannot store', () => {
  const page = parseQuestionPage({
    content: [question({ text: 'Bu \0ürün var mı?' }), question({ text: '\0' })],
    totalPages: 1,
  });
  expect(page.items.map((i) => i.questionText)).toEqual(['Bu ürün var mı?']);
  expect(page.invalid).toBe(1);
});

describe('TrendyolQuestionsSync', () => {
  const setup = (
    opts: {
      channel?: string;
      liveCallsAllowed?: boolean;
      oldestWaiting?: Date;
      pages?: { items: ReturnType<typeof parseQuestionPage>['items']; totalPages: number; invalid: number }[];
    } = {},
  ) => {
    const stats = emptyStats();
    const defaultPage = parseQuestionPage({
      content: [question()],
      totalPages: 1,
    });
    const listQuestions = vi.fn();
    if (opts.pages) {
      for (const p of opts.pages) listQuestions.mockResolvedValueOnce(p);
    } else {
      listQuestions.mockResolvedValue({ ...defaultPage, invalid: 1 });
    }
    const adapter = { listQuestions };
    const questions = {
      oldestWaitingAt: vi.fn(() =>
        Promise.resolve(opts.oldestWaiting ?? null),
      ),
      upsertMany: vi.fn((_owner: unknown, items: unknown[]) =>
        Promise.resolve({
          created: items.length,
          updated: 0,
          unchanged: 0,
        }),
      ),
    };
    const registerKind = vi.fn();
    const ctx = {
      tenantId: 't',
      companyId: 'c',
      channelAccountId: 'acc',
      channel: opts.channel ?? 'trendyol',
      syncJobId: 'j',
      attempt: 1,
      credentials: {},
      liveCallsAllowed: opts.liveCallsAllowed ?? true,
      stats,
      takeRate: vi.fn(() => Promise.resolve()),
      claim: vi.fn(),
      linkLocal: vi.fn(),
    } as unknown as SyncContext;
    const svc = new TrendyolQuestionsSync(
      { registerKind } as never,
      questions as never,
      adapter as never,
    );
    return { svc, ctx, stats, adapter, questions, registerKind };
  };

  it('registers trendyol.questions.pull with usesLiveApi=true', () => {
    const { svc, registerKind } = setup();
    svc.onModuleInit();
    expect(registerKind).toHaveBeenCalledWith(
      TRENDYOL_QUESTIONS_PULL,
      expect.any(Function),
      expect.objectContaining({
        parse: parseQuestionsPayload,
        usesLiveApi: true,
      }),
    );
  });

  it('splits 30 days into 14-day windows', async () => {
    const { svc, ctx, adapter } = setup();
    const now = new Date(1_764_000_000_000);
    await svc.run(ctx, 30, now);
    const calls = adapter.listQuestions.mock.calls as unknown as [
      unknown,
      Date,
      Date,
      number,
      number,
    ][];
    const day = 86_400_000;
    expect(
      calls.map(([, s, e, page, size]) => [
        (now.getTime() - s.getTime()) / day,
        (now.getTime() - e.getTime()) / day,
        page,
        size,
      ]),
    ).toEqual([
      [14, 0, 0, 50],
      [28, 14, 0, 50],
      [30, 28, 0, 50],
    ]);
    expect(ctx.takeRate).toHaveBeenCalledTimes(3);
  });

  it('paginates through totalPages, takes rate before each call, and accumulates stats', async () => {
    const p0 = parseQuestionPage({
      content: [question({ id: 1 })],
      totalPages: 3,
    });
    const p1 = parseQuestionPage({
      content: [question({ id: 2 }), { id: 'bad' }],
      totalPages: 3,
    });
    const p2 = parseQuestionPage({ content: [], totalPages: 3 });
    const { svc, ctx, stats, adapter, questions } = setup({
      pages: [p0, p1, p2],
    });
    questions.upsertMany
      .mockResolvedValueOnce({ created: 1, updated: 0, unchanged: 0 })
      .mockResolvedValueOnce({ created: 0, updated: 1, unchanged: 0 });

    await svc.run(ctx, 7, new Date(1_764_000_000_000));

    expect(adapter.listQuestions).toHaveBeenCalledTimes(3);
    expect(
      adapter.listQuestions.mock.calls.map((c) => c[3]),
    ).toEqual([0, 1, 2]);
    expect(ctx.takeRate).toHaveBeenCalledTimes(3);
    // Page 2 had 0 items so upsertMany was only called twice.
    expect(questions.upsertMany).toHaveBeenCalledTimes(2);
    expect(questions.upsertMany).toHaveBeenCalledWith(
      { companyId: 'c', channelAccountId: 'acc', channel: 'trendyol' },
      p0.items,
    );
    expect(stats).toMatchObject({
      processed: 2,
      created: 1,
      updated: 1,
      unchanged: 0,
      skipped: 1,
    });
  });

  it.each([
    ['reaches back to the oldest waiting question', 45, 45],
    ['caps the reach at 60 days', 200, 60],
    ['keeps the requested range when it is wider', 3, 30],
  ])('%s', async (_name, waitingDays, expectedDays) => {
    const day = 86_400_000;
    const now = new Date(1_764_000_000_000);
    const { svc, ctx, adapter, questions } = setup({
      oldestWaiting: new Date(now.getTime() - waitingDays * day),
    });
    await svc.run(ctx, 30, now);
    expect(questions.oldestWaitingAt).toHaveBeenCalledWith('acc');
    const starts = adapter.listQuestions.mock.calls.map(
      (c) => (now.getTime() - (c[1] as Date).getTime()) / day,
    );
    expect(Math.max(...starts)).toBeCloseTo(expectedDays, 2);
  });

  it('fails instead of reporting success when MAX_PAGES cuts the window', async () => {
    const { svc, ctx, adapter } = setup();
    adapter.listQuestions.mockResolvedValue({
      items: [],
      totalPages: MAX_PAGES + 5,
      invalid: 0,
    });
    await expect(
      svc.run(ctx, 1, new Date(1_764_000_000_000)),
    ).rejects.toMatchObject({ code: 'CHANNEL_PAGE_LIMIT' });
    expect(adapter.listQuestions).toHaveBeenCalledTimes(MAX_PAGES);
    expect(ctx.takeRate).toHaveBeenCalledTimes(MAX_PAGES);
  });

  it('makes no call while live calls are off', async () => {
    const { svc, ctx, adapter, questions } = setup({ liveCallsAllowed: false });
    await expect(svc.run(ctx, 7)).rejects.toMatchObject({
      code: 'SYNC_LIVE_CALLS_DISABLED',
    });
    expect(adapter.listQuestions).not.toHaveBeenCalled();
    expect(ctx.takeRate).not.toHaveBeenCalled();
    expect(questions.upsertMany).not.toHaveBeenCalled();
  });

  it('rejects a non-trendyol channel without calling the API', async () => {
    const { svc, ctx, adapter, questions } = setup({ channel: 'hepsiburada' });
    await expect(svc.run(ctx, 7)).rejects.toMatchObject({
      code: 'SYNC_INVALID_PAYLOAD',
    });
    expect(adapter.listQuestions).not.toHaveBeenCalled();
    expect(ctx.takeRate).not.toHaveBeenCalled();
    expect(questions.upsertMany).not.toHaveBeenCalled();
  });
});
