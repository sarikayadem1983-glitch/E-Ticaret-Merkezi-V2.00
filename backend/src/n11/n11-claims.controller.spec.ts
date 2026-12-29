import { expect, it, vi } from 'vitest';
import { SyncError } from '../sync/sync-errors.js';
import { N11ClaimsController, parseN11ClaimRejectBody } from './n11-claims.controller.js';

const user = { sub: 'u1' } as never;
const C = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-000000000002';
const claim = (claimId: string) => ({
  claimId,
  status: 'REQUESTED',
  requestedAt: '2026-12-20',
  orderNumber: '203',
  productName: 'Kılıf',
  quantity: 1,
  reason: 'Vazgeçtim',
});
function setup(o: { channel?: string; live?: boolean; pageCount?: number } = {}) {
  const access = { assertCompanyPermission: vi.fn(async () => undefined) };
  const audit = { record: vi.fn(async () => undefined) };
  const hits = { hit: vi.fn(async () => undefined) };
  const adapter = {
    listWaitingClaims: vi.fn(async (_c: unknown, q: { page: number }) => ({
      items: [claim(String(100 + q.page))],
      count: 1,
      pageCount: o.pageCount ?? 1,
    })),
    approveClaim: vi.fn(async () => undefined),
    denyClaim: vi.fn(async () => undefined),
  };
  const controller = new N11ClaimsController(
    access as never,
    audit as never,
    {
      get: vi.fn(async () => ({ data: { channel: o.channel ?? 'n11' } })),
      credentialsFor: vi.fn(async () => ({ appKey: 'k', appSecret: 's' })),
    } as never,
    { liveCallsAllowed: o.live ?? true } as never,
    { take: vi.fn(async () => ({ ok: true })) } as never,
    hits as never,
    adapter as never,
  );
  return { controller, access, audit, hits, adapter };
}
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): { code: string } }) => ({
      status: e.getStatus(),
      code: e.getResponse().code,
    }),
  );

it('parses the reject body strictly', () => {
  expect(parseN11ClaimRejectBody({ reasonId: 2, note: ' kırık ' })).toEqual({
    reasonId: 2,
    note: 'kırık',
  });
  for (const bad of [
    null,
    { reasonId: 23, note: 'x' },
    { reasonId: '2', note: 'x' },
    { reasonId: 2, note: ' ' },
    { reasonId: 2, note: 'x'.repeat(501) },
    { reasonId: 2, note: 'x', y: 1 },
  ])
    expect(() => parseN11ClaimRejectBody(bad)).toThrow('Geçersiz istek');
});

it('lists every page up to five', async () => {
  const one = setup();
  expect(await one.controller.waiting(user, C, A)).toEqual({
    data: [claim('100')],
    meta: { truncated: false },
  });
  expect(one.access.assertCompanyPermission).toHaveBeenCalledWith(user, C, 'orders:write');
  const many = setup({ pageCount: 6 });
  const r = await many.controller.waiting(user, C, A);
  expect(r.data).toHaveLength(5);
  expect(r.meta.truncated).toBe(true);
  const five = setup({ pageCount: 5 });
  expect((await five.controller.waiting(user, C, A)).meta.truncated).toBe(false);
});

it('approves and rejects once, without the note in the audit', async () => {
  const s = setup();
  expect(await s.controller.approve(user, C, A, '100', undefined)).toEqual({
    data: { claimId: '100', approved: true },
  });
  expect(
    await s.controller.reject(user, C, A, '100', { reasonId: 2, note: 'gizli not' }),
  ).toEqual({ data: { claimId: '100', rejected: true } });
  expect(s.adapter.denyClaim).toHaveBeenCalledWith(expect.anything(), {
    claimId: '100',
    reasonId: 2,
    note: 'gizli not',
  });
  expect(s.audit.record).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(s.audit.record.mock.calls)).not.toContain('gizli');
});

it('refuses other channels, live calls off and bad ids', async () => {
  expect(await failure(setup({ channel: 'trendyol' }).controller.waiting(user, C, A))).toMatchObject({ status: 422, code: 'CHANNEL_NOT_SUPPORTED' });
  const off = setup({ live: false });
  expect(await failure(off.controller.approve(user, C, A, '100', {}))).toMatchObject({ code: 'SYNC_LIVE_CALLS_DISABLED' });
  expect(off.adapter.approveClaim).not.toHaveBeenCalled();
  expect(await failure(setup().controller.approve(user, C, A, '1<2', {}))).toMatchObject({ status: 422 });
});

it('reports an unclear write as unknown', async () => {
  const s = setup();
  s.adapter.approveClaim.mockRejectedValue(new SyncError('NETWORK_UNAVAILABLE', 'transient'));
  expect(await failure(s.controller.approve(user, C, A, '100', {}))).toEqual({ status: 504, code: 'CHANNEL_RESULT_UNKNOWN' });
  expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ after: expect.objectContaining({ outcome: 'unknown' }) }));
});
