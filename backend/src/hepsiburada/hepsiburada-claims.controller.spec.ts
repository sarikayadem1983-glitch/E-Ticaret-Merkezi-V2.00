import { describe, expect, it, vi } from 'vitest';
import { httpFailure, SyncError } from '../sync/sync-errors.js';
import {
  HB_CLAIMS_LIST_LIMIT,
  HB_CLAIMS_WRITE_LIMIT,
  HB_SAME_CLAIM_LIMIT,
  HepsiburadaClaimsController,
  parseHbClaimAcceptBody,
  parseHbClaimRejectBody,
} from './hepsiburada-claims.controller.js';

const user = { sub: 'u1' } as never;
const C = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-000000000002';
const creds = {
  merchantId: '00000000-0000-4000-8000-000000000003',
  username: 'u',
  password: 'p',
  userAgent: 'ua',
};

function setup(opts: { channel?: string; live?: boolean } = {}) {
  const access = { assertCompanyPermission: vi.fn(() => Promise.resolve()) };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const channels = {
    get: vi.fn(() =>
      Promise.resolve({ data: { channel: opts.channel ?? 'hepsiburada' } }),
    ),
    credentialsFor: vi.fn(() => Promise.resolve(creds)),
  };
  const limiter = { take: vi.fn(() => Promise.resolve({ ok: true })) };
  const hits = { hit: vi.fn(() => Promise.resolve()) };
  const adapter = {
    listWaitingClaims: vi.fn(() =>
      Promise.resolve({
        items: [
          {
            claimNumber: '1001',
            status: 'AwaitingAction',
            createdAt: '2026-12-20T10:00:00Z' as string | null,
            orderNumber: 'HB-1' as string | null,
          },
        ],
        count: 1,
      }),
    ),
    acceptClaim: vi.fn(() => Promise.resolve()),
    rejectClaim: vi.fn(() => Promise.resolve()),
  };
  const controller = new HepsiburadaClaimsController(
    access as never,
    audit as never,
    channels as never,
    { liveCallsAllowed: opts.live ?? true } as never,
    limiter as never,
    hits as never,
    adapter as never,
  );
  return { controller, access, audit, channels, limiter, hits, adapter };
}

const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => {
      const ex = e as {
        getStatus(): number;
        getResponse(): { code: string; message?: string };
      };
      return {
        status: ex.getStatus(),
        code: ex.getResponse().code,
        message: ex.getResponse().message,
      };
    },
  );

describe('Hepsiburada claim body parsers', () => {
  it('validates accept body strictly', () => {
    expect(parseHbClaimAcceptBody({ finalizedWith: 'Refund' })).toEqual({
      finalizedWith: 'Refund',
    });
    expect(parseHbClaimAcceptBody({ finalizedWith: 'Change' })).toEqual({
      finalizedWith: 'Change',
    });
    for (const bad of [
      null,
      [],
      {},
      { finalizedWith: 'Other' },
      { finalizedWith: 'Refund', extra: 1 },
    ]) {
      expect(() => parseHbClaimAcceptBody(bad)).toThrow('Geçersiz istek');
    }
  });

  it('validates reject body strictly', () => {
    expect(
      parseHbClaimRejectBody({
        reason: 'ProductIsDamaged',
        statement: '  Kutu kırık  ',
      }),
    ).toEqual({ reason: 'ProductIsDamaged', statement: 'Kutu kırık' });
    for (const bad of [
      null,
      [],
      { reason: 'Other' },
      { reason: 'InvalidReason', statement: 'x' },
      { reason: 'Other', statement: '   ' },
      { reason: 'Other', statement: 'a'.repeat(501) },
      { reason: 'Other', statement: 'ok', extra: 1 },
    ]) {
      expect(() => parseHbClaimRejectBody(bad)).toThrow('Geçersiz istek');
    }
  });
});

describe('HepsiburadaClaimsController', () => {
  it('lists waiting claims, stops when count < 100, and caps at 5 pages with truncated: true', async () => {
    const s1 = setup();
    const r1 = await s1.controller.waiting(user, C, A);
    expect(r1).toEqual({
      data: [
        {
          claimNumber: '1001',
          status: 'AwaitingAction',
          createdAt: '2026-12-20T10:00:00Z',
          orderNumber: 'HB-1',
        },
      ],
      meta: { truncated: false },
    });
    expect(s1.hits.hit).toHaveBeenCalledWith(
      `hb-claims-waiting:${A}`,
      HB_CLAIMS_LIST_LIMIT,
    );
    expect(s1.adapter.listWaitingClaims).toHaveBeenCalledTimes(1);

    // 5 full pages of 100 -> stops at 5 pages and sets truncated: true
    const s2 = setup();
    let pageIdx = 0;
    s2.adapter.listWaitingClaims.mockImplementation(() => {
      const start = pageIdx * 100;
      pageIdx += 1;
      return Promise.resolve({
        items: Array.from({ length: 100 }, (_, i) => ({
          claimNumber: String(start + i + 1),
          status: 'AwaitingAction',
          createdAt: null,
          orderNumber: null,
        })),
        count: 100,
      });
    });
    const r2 = await s2.controller.waiting(user, C, A);
    expect(s2.adapter.listWaitingClaims).toHaveBeenCalledTimes(5);
    expect(s2.limiter.take).toHaveBeenCalledTimes(5);
    expect(r2.data).toHaveLength(500);
    expect(r2.meta).toEqual({ truncated: true });
  });

  it('accepts and rejects a claim, auditing without storing reject statement text', async () => {
    const { controller, adapter, hits, audit } = setup();
    await expect(
      controller.accept(user, C, A, '123456', { finalizedWith: 'Refund' }),
    ).resolves.toEqual({ data: { claimNumber: '123456', accepted: true } });
    expect(adapter.acceptClaim).toHaveBeenCalledWith(creds, '123456', 'Refund');
    expect(hits.hit).toHaveBeenNthCalledWith(
      1,
      'hb-claims-write:u1',
      HB_CLAIMS_WRITE_LIMIT,
    );
    expect(hits.hit).toHaveBeenNthCalledWith(
      2,
      `hb-claims-write:${A}:123456`,
      HB_SAME_CLAIM_LIMIT,
    );
    expect(audit.record).toHaveBeenCalledWith({
      action: 'UPDATE',
      module: 'hepsiburada',
      entityType: 'HepsiburadaClaim',
      entityId: null,
      after: {
        accountId: A,
        claimNumber: '123456',
        accepted: true,
        finalizedWith: 'Refund',
        outcome: 'sent',
      },
    });

    const secretStatement = 'Müşteri yanlış ürün göndermiş';
    await expect(
      controller.reject(user, C, A, '654321', {
        reason: 'CustomerReturnedWrongItem',
        statement: secretStatement,
      }),
    ).resolves.toEqual({ data: { claimNumber: '654321', rejected: true } });
    expect(adapter.rejectClaim).toHaveBeenCalledWith(
      creds,
      '654321',
      'CustomerReturnedWrongItem',
      secretStatement,
    );
    const lastAudit = (audit.record.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];
    expect(lastAudit).toEqual({
      action: 'UPDATE',
      module: 'hepsiburada',
      entityType: 'HepsiburadaClaim',
      entityId: null,
      after: {
        accountId: A,
        claimNumber: '654321',
        rejected: true,
        reason: 'CustomerReturnedWrongItem',
        outcome: 'sent',
      },
    });
    expect(JSON.stringify(lastAudit)).not.toContain(secretStatement);
  });

  it('refuses invalid claimNumber, non-hepsiburada accounts, and live-off in order before live calls', async () => {
    const sBad = setup();
    expect(
      await failure(
        sBad.controller.accept(user, C, A, 'not-numeric', {
          finalizedWith: 'Refund',
        }),
      ),
    ).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(sBad.access.assertCompanyPermission).not.toHaveBeenCalled();

    const sChan = setup({ channel: 'trendyol' });
    expect(
      await failure(
        sChan.controller.accept(user, C, A, '123', { finalizedWith: 'Refund' }),
      ),
    ).toMatchObject({ status: 422, code: 'CHANNEL_NOT_SUPPORTED' });
    expect(sChan.access.assertCompanyPermission).toHaveBeenCalledWith(
      user,
      C,
      'orders:write',
    );
    expect(sChan.limiter.take).not.toHaveBeenCalled();

    const sLive = setup({ live: false });
    expect(
      await failure(
        sLive.controller.reject(user, C, A, '123', {
          reason: 'Other',
          statement: 'x',
        }),
      ),
    ).toMatchObject({ status: 422, code: 'SYNC_LIVE_CALLS_DISABLED' });
    expect(sLive.adapter.rejectClaim).not.toHaveBeenCalled();
  });

  it('maps transient write errors to 504 CHANNEL_RESULT_UNKNOWN with unknown audit, permanent to 502, read transient to 502, and swallows audit errors', async () => {
    const s1 = setup();
    s1.adapter.acceptClaim.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    expect(
      await failure(
        s1.controller.accept(user, C, A, '111', { finalizedWith: 'Change' }),
      ),
    ).toMatchObject({ status: 504, code: 'CHANNEL_RESULT_UNKNOWN' });
    expect(s1.audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'hepsiburada',
        entityType: 'HepsiburadaClaim',
        after: expect.objectContaining({ outcome: 'unknown' }),
      }),
    );

    const s2 = setup();
    s2.adapter.rejectClaim.mockRejectedValueOnce(httpFailure(400) as never);
    expect(
      await failure(
        s2.controller.reject(user, C, A, '222', {
          reason: 'Other',
          statement: 'x',
        }),
      ),
    ).toMatchObject({ status: 502, code: 'CHANNEL_REJECTED_400' });
    expect(s2.audit.record).not.toHaveBeenCalled();

    const sRead = setup();
    sRead.adapter.listWaitingClaims.mockRejectedValueOnce(
      new SyncError('CHANNEL_TIMEOUT', 'transient') as never,
    );
    expect(await failure(sRead.controller.waiting(user, C, A))).toMatchObject({
      status: 502,
      code: 'CHANNEL_TIMEOUT',
    });

    // Audit failure swallowed on success
    const sAud = setup();
    sAud.audit.record.mockRejectedValueOnce(new Error('db') as never);
    await expect(
      sAud.controller.accept(user, C, A, '333', { finalizedWith: 'Refund' }),
    ).resolves.toEqual({ data: { claimNumber: '333', accepted: true } });

    // 429 on empty budget does not burn same-claim lock
    const sRl = setup();
    sRl.limiter.take.mockResolvedValueOnce({ ok: false } as never);
    expect(
      await failure(
        sRl.controller.accept(user, C, A, '444', { finalizedWith: 'Refund' }),
      ),
    ).toMatchObject({ status: 429, code: 'CHANNEL_RATE_LIMITED' });
    expect(sRl.hits.hit).toHaveBeenCalledTimes(1);
    expect(sRl.hits.hit).toHaveBeenCalledWith(
      'hb-claims-write:u1',
      HB_CLAIMS_WRITE_LIMIT,
    );
  });
});
