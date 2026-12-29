import { describe, expect, it, vi } from 'vitest';
import { TrendyolAdapter } from '../channels/trendyol.adapter.js';
import { SyncError } from '../sync/sync-errors.js';
import {
  parseAnswerBody,
  TrendyolQuestionsController,
} from './trendyol-questions.controller.js';

const creds = { supplierId: '123', apiKey: 'k', apiSecret: 's' };
const user = { sub: 'u1' } as never;
const C = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-000000000002';
const Q = '00000000-0000-4000-8000-000000000003';
const TEXT = 'Evet, kılıfla da şarj eder.';

describe('TrendyolAdapter.answerQuestion', () => {
  it.each(['{"answerId":0}', 'Cevabınız başarıyla kaydedilmiştir.', ''])(
    'posts the trimmed text and ignores the body %#',
    async (body) => {
      const f = vi.fn(() => Promise.resolve(new Response(body)));
      const a = new TrendyolAdapter('https://x.test', f as never);
      await a.answerQuestion(creds, '771', `  ${TEXT} `);
      expect(f).toHaveBeenCalledTimes(1);
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(
        'https://x.test/integration/qna/sellers/123/questions/771/answers',
      );
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ text: TEXT });
    },
  );

  it('refuses bad input without calling Trendyol', async () => {
    const f = vi.fn();
    const a = new TrendyolAdapter('https://x.test', f as never);
    for (const [id, text] of [
      ['7/1', TEXT],
      ['', TEXT],
      ['771', ' kısa      '],
      ['771', 'x'.repeat(2001)],
    ]) {
      await expect(a.answerQuestion(creds, id, text)).rejects.toThrow(
        'SYNC_INVALID_PAYLOAD',
      );
    }
    expect(f).not.toHaveBeenCalled();
  });
});

describe('parseAnswerBody', () => {
  it('trims and accepts 10-2000 characters', () => {
    expect(parseAnswerBody({ text: ' 1234567890 ' })).toEqual({
      text: '1234567890',
    });
    expect(parseAnswerBody({ text: 'x'.repeat(2000) }).text).toHaveLength(2000);
  });

  it.each([
    null,
    [],
    {},
    { text: 5 },
    { text: '123456789 ' },
    { text: 'x'.repeat(2001) },
    { text: TEXT, extra: 1 },
  ])('refuses %#', (body) => {
    expect(() => parseAnswerBody(body)).toThrow('Geçersiz istek');
  });
});

function setup(
  opts: {
    channel?: string;
    isActive?: boolean;
    live?: boolean;
    question?: object | null;
    fail?: Error;
  } = {},
) {
  const access = { assertCompanyPermission: vi.fn(() => Promise.resolve()) };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const channels = {
    get: vi.fn(() =>
      Promise.resolve({
        data: {
          channel: opts.channel ?? 'trendyol',
          isActive: opts.isActive ?? true,
        },
      }),
    ),
    credentialsFor: vi.fn(() => Promise.resolve(creds)),
  };
  const questions = {
    findForAnswer: vi.fn(() =>
      Promise.resolve(
        opts.question === undefined
          ? { id: Q, externalId: '771', status: 'WAITING' }
          : opts.question,
      ),
    ),
    markAnswered: vi.fn(() => Promise.resolve(true)),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const adapter = {
    answerQuestion: vi.fn(() =>
      opts.fail ? Promise.reject(opts.fail) : Promise.resolve(),
    ),
  };
  const c = new TrendyolQuestionsController(
    access as never,
    audit as never,
    channels as never,
    questions as never,
    { liveCallsAllowed: opts.live ?? true } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  const send = () => c.answer(user, C, A, Q, { text: TEXT });
  return { access, audit, channels, questions, limiter, hits, adapter, send };
}

const failure = async (p: Promise<unknown>) => {
  const e = (await p.then(
    () => {
      throw new Error('expected a refusal');
    },
    (x: unknown) => x,
  )) as { getStatus(): number; getResponse(): { code: string } };
  return [e.getStatus(), e.getResponse().code];
};

describe('TrendyolQuestionsController', () => {
  it('sends once, stores the answer and audits without its text', async () => {
    const s = setup();
    const r = await s.send();
    expect(r.data).toMatchObject({ id: Q, status: 'ANSWERED', answer: TEXT });
    expect(s.access.assertCompanyPermission).toHaveBeenCalledWith(
      user,
      C,
      'orders:write',
    );
    expect(s.questions.findForAnswer).toHaveBeenCalledWith(C, A, Q);
    expect(s.adapter.answerQuestion).toHaveBeenCalledTimes(1);
    expect(s.adapter.answerQuestion).toHaveBeenCalledWith(creds, '771', TEXT);
    expect(s.questions.markAnswered).toHaveBeenCalledWith(
      Q,
      TEXT,
      expect.any(Date),
    );
    expect(s.hits.hit).toHaveBeenLastCalledWith(`questions-answer:${A}:${Q}`, {
      limit: 1,
      windowMs: 60_000,
    });
    expect(s.audit.record).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.audit.record.mock.calls)).not.toContain(TEXT);
  });

  it.each([
    [{ channel: 'hepsiburada' }, 422, 'CHANNEL_NOT_SUPPORTED'],
    [{ isActive: false }, 422, 'CHANNEL_ACCOUNT_INACTIVE'],
    [{ live: false }, 422, 'SYNC_LIVE_CALLS_DISABLED'],
    [{ question: null }, 404, 'NOT_FOUND'],
    [
      { question: { id: Q, externalId: '771', status: 'ANSWERED' } },
      409,
      'QUESTION_NOT_WAITING',
    ],
  ])('refuses before any live call %#', async (opts, status, code) => {
    const s = setup(opts);
    expect(await failure(s.send())).toEqual([status, code]);
    expect(s.adapter.answerQuestion).not.toHaveBeenCalled();
  });

  it('does not send when a limit is hit', async () => {
    const s = setup();
    s.hits.hit.mockRejectedValue(new Error('429'));
    await expect(s.send()).rejects.toThrow('429');
    expect(s.adapter.answerQuestion).not.toHaveBeenCalled();
    const b = setup();
    b.limiter.take.mockResolvedValue({ ok: false });
    expect(await failure(b.send())).toEqual([429, 'CHANNEL_RATE_LIMITED']);
    expect(b.adapter.answerQuestion).not.toHaveBeenCalled();
  });

  it.each([
    [new SyncError('CHANNEL_TIMEOUT', 'transient'), 504, 'CHANNEL_RESULT_UNKNOWN'],
    [new SyncError('CHANNEL_HTTP_503', 'transient'), 504, 'CHANNEL_RESULT_UNKNOWN'],
    [new SyncError('CHANNEL_RATE_LIMITED', 'rate_limited'), 429, 'CHANNEL_RATE_LIMITED'],
    [new SyncError('CHANNEL_REJECTED_400', 'permanent'), 502, 'CHANNEL_REJECTED_400'],
    [new SyncError('CHANNEL_AUTH_FAILED', 'auth'), 502, 'CHANNEL_AUTH_FAILED'],
  ])('maps a failed send, never retries or marks it %#', async (fail, status, code) => {
    const s = setup({ fail });
    expect(await failure(s.send())).toEqual([status, code]);
    expect(s.adapter.answerQuestion).toHaveBeenCalledTimes(1);
    expect(s.questions.markAnswered).not.toHaveBeenCalled();
  });

  it('stays a success when only the local follow-up fails', async () => {
    const s = setup();
    s.questions.markAnswered.mockRejectedValue(new Error('db'));
    s.audit.record.mockRejectedValue(new Error('db'));
    await expect(s.send()).resolves.toMatchObject({
      data: { status: 'ANSWERED' },
    });
  });
});
